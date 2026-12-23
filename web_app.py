"""Веб-интерфейс учебной двумерной модели MuJoCo из лабораторной №1."""
import asyncio
import math
from collections import deque
from contextlib import suppress
from pathlib import Path

import mujoco
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab_core import HEIGHT, planning, control

ROOT = Path(__file__).resolve().parent
MIN_FREQUENCY = 5
MAX_FREQUENCY = 1000
MODEL = mujoco.MjModel.from_xml_string((ROOT / "drone.xml").read_text(encoding="utf-8"))
DT = float(MODEL.opt.timestep)
PHYSICS_HZ = round(1 / DT)
BODY = MODEL.body("drone").id
app = FastAPI(title="Physical AI · Flight Lab")
app.mount("/static", StaticFiles(directory=ROOT / "web"), name="static")
slots = asyncio.Semaphore(8)

@app.get("/")
async def index():
    return FileResponse(ROOT / "web/index.html")

@app.get("/healthz")
async def health():
    return {"status": "ok", "engine": "MuJoCo", "dimension": 2}


class Experiment:
    """Непрерывное выполнение того же сценария, что в main.py."""
    def __init__(self):
        self.data = mujoco.MjData(MODEL)
        self.prediction = mujoco.MjData(MODEL)
        self.wind = 0.6
        self.frequency = 500
        self.fault = False
        self.paused = False
        self.reset()

    def reset(self):
        mujoco.mj_resetData(MODEL, self.data)
        mujoco.mj_resetData(MODEL, self.prediction)
        self.data.qpos[:] = (0, HEIGHT, 0.12)
        self.prediction.qpos[:] = self.data.qpos
        self.residuals = deque(maxlen=25)
        self.rng = np.random.default_rng(42)
        self.reserve = False
        self.failed = False
        self.step = 0
        self.control_phase = PHYSICS_HZ
        self.measured_angle = float(self.data.qpos[2])
        self.paused = False
        mujoco.mj_forward(MODEL, self.data)
        mujoco.mj_forward(MODEL, self.prediction)

    def configure(self, msg):
        kind = msg.get("type")
        if kind == "reset":
            self.reset()
        elif kind == "pause":
            self.paused = not self.paused
        elif kind == "config":
            wind = msg.get("wind")
            freq = msg.get("frequency")
            fault = msg.get("fault")
            if type(wind) in (float, int) and math.isfinite(wind):
                self.wind = max(-2.0, min(2.0, float(wind)))
            if type(freq) is int and MIN_FREQUENCY <= freq <= MAX_FREQUENCY:
                self.frequency = freq
            if type(fault) is bool and fault != self.fault:
                self.fault = fault
                if not fault:
                    self.reserve = False
                    self.residuals.clear()

    def tick(self, dt):
        if self.paused or self.failed:
            return
        steps = round(dt / DT)
        for _ in range(steps):
            true = np.concatenate((self.data.qpos, self.data.qvel))
            measured = true.copy()
            measured[2] += self.rng.normal(0, 0.1 if self.fault else 0.002)
            self.measured_angle = float(measured[2])
            if self.control_phase >= PHYSICS_HZ:
                self.control_phase -= PHYSICS_HZ
                used = measured.copy()
                self.residuals.append(measured[2] - self.prediction.qpos[2])
                if self.fault and not self.reserve and len(self.residuals) == 25 and np.var(self.residuals) > 0.0025:
                    self.reserve = True
                if self.reserve:
                    used[2] = self.prediction.qpos[2]
                thrust, torque = planning(used)
                control(self.data, thrust, torque)

            # Как в исследовании: при достижении порога фиксируем отказ,
            # а не рисуем искусственную анимацию падения.
            if true[1] <= 0.2 or abs(true[2]) >= np.pi / 3:
                self.failed = True
                break

            self.data.xfrc_applied[BODY, 0] = self.wind if self.data.time >= 1 else 0
            self.prediction.ctrl[:] = self.data.ctrl
            mujoco.mj_step(MODEL, self.prediction)
            mujoco.mj_step(MODEL, self.data)
            self.step += 1
            self.control_phase += self.frequency

    def snapshot(self):
        x, z, angle = (float(v) for v in self.data.qpos)
        return {
            "time": round(float(self.data.time), 3),
            "x": round(x, 5), "z": round(z, 5), "angle": round(angle, 5),
            "measured_angle": round(self.measured_angle, 5),
            "predicted_angle": round(float(self.prediction.qpos[2]), 5),
            "fault": self.fault, "reserve": self.reserve, "failed": self.failed,
            "paused": self.paused, "wind": self.wind, "frequency": self.frequency,
            "actual_wind": float(self.data.xfrc_applied[BODY, 0])
        }


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    # Один независимый эксперимент на вкладку. Ограничиваем число сессий.
    if slots.locked():
        await ws.close(code=1013)
        return
    async with slots:
        await ws.accept()
        run = Experiment()

        async def receive():
            while True:
                message = await ws.receive_json()
                if isinstance(message, dict):
                    run.configure(message)

        receiver = asyncio.create_task(receive())
        try:
            loop = asyncio.get_running_loop()
            next_frame = loop.time()
            while not receiver.done():
                run.tick(0.04)
                await ws.send_json(run.snapshot())
                next_frame = max(next_frame + 0.04, loop.time())
                await asyncio.sleep(max(0, next_frame - loop.time()))
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            receiver.cancel()
            with suppress(asyncio.CancelledError, WebSocketDisconnect, ValueError, RuntimeError):
                await receiver


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("web_app:app", host="127.0.0.1", port=8080)
