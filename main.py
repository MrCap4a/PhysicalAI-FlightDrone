"""Лабораторная №1. 2D-квадрокоптер при боковом ветре."""

import csv
from collections import deque
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import mujoco
import numpy as np
from lab_core import HEIGHT, planning, control


ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "results"
DURATION = 8.0
WIND = 0.6


def simulate(frequency=500, delay_ms=0, controller=True, fault=False, detector=False):
    model = mujoco.MjModel.from_xml_path(str(ROOT / "drone.xml"))
    if not controller:
        model.opt.timestep = 0.002
    dt = model.opt.timestep
    data = mujoco.MjData(model)
    data.qpos[:] = (0, HEIGHT, 0.12)
    body = model.body("drone").id

    # Резерв прогнозирует угол по командам моторов, без чтения истинного угла.
    prediction = mujoco.MjData(model)
    prediction.qpos[:] = data.qpos
    delay_steps = round(delay_ms / (1000 * dt))
    control_steps = round(1 / (frequency * dt))
    buffer = deque(maxlen=delay_steps + 1)
    residuals = deque(maxlen=25)
    rng = np.random.default_rng(42)
    switched_at = None
    failure = None
    log = []
    total_steps = round(DURATION / dt)

    for step in range(total_steps + 1):
        time = float(data.time)
        true = np.concatenate((data.qpos, data.qvel))
        measured = true.copy()
        # Perception. С 2 с шум угла увеличивается до 0,1 рад при отказе.
        sigma = 0.1 if fault and step * dt >= 2 else 0.002
        measured[2] += rng.normal(0, sigma)
        if not buffer:
            buffer.extend([measured] * delay_steps)
        buffer.append(measured)
        delayed = buffer[0]

        if controller and step % control_steps == 0:
            used = delayed.copy()
            if detector:
                residuals.append(measured[2] - prediction.qpos[2])
                if switched_at is None and len(residuals) == 25 and np.var(residuals) > 0.0025:
                    switched_at = time
                if switched_at is not None:
                    used[2] = prediction.qpos[2]
            thrust, torque = planning(used)
            control(data, thrust, torque)

        log.append((time, true[0], true[1], true[2], measured[2], delayed[2]))
        if true[1] <= 0.2 or abs(true[2]) >= np.pi / 3:
            failure = time
            break
        if step == total_steps:
            break

        # Ветер действует на центр масс после первой секунды.
        data.xfrc_applied[body, 0] = WIND if step * dt >= 1 else 0
        if detector:
            prediction.ctrl[:] = data.ctrl
            mujoco.mj_step(model, prediction)
        mujoco.mj_step(model, data)

    return np.array(log), failure, switched_at


def save_graph(filename, title, ylabel, curves, switch=None):
    """Кривая задаётся тройкой: время, значения Y, подпись."""
    fig, axis = plt.subplots(figsize=(8, 3.6))
    if switch is not None:
        axis.axvline(switch, color="#555555", linestyle="--", label=f"Переход: {switch:.3f} с")
    for time, values, label in curves:
        if label == "Истинный угол":
            axis.plot(time, values, label=label, color="#075294", linewidth=1.1,
                      marker="o", markerfacecolor="white", markersize=3, markevery=35, zorder=4)
        else:
            color = {"С шумом": "#af380d", "С шумом и задержкой": "#00794e"}.get(label)
            axis.plot(time, values, label=label, color=color, linewidth=1.2)
    axis.set(title=title, xlabel="Время, с", ylabel=ylabel)
    axis.grid(alpha=0.25)
    axis.legend(fontsize=8, loc="best")
    fig.tight_layout()
    fig.savefig(RESULTS / filename, dpi=160)
    plt.close(fig)


def summary(label, run):
    log, failure, switched = run
    return [
        label, "" if failure is None else round(failure, 3),
        round(float(np.max(np.abs(log[:, 1]))), 3),
        round(float(np.max(np.abs(log[:, 2] - HEIGHT))), 3),
        round(float(np.sqrt(np.mean(log[:, 3] ** 2))), 4),
        "" if switched is None else round(switched, 3),
    ]


def main():
    RESULTS.mkdir(exist_ok=True)
    baseline = simulate(controller=False)
    nominal = simulate()
    frequencies = [1000, 500, 200, 100, 50, 20, 10, 5]
    delays = [0, 5, 10, 20, 50, 100, 200]
    frequency_runs = [simulate(frequency=freq) for freq in frequencies]
    delay_runs = [simulate(delay_ms=delay) for delay in delays]
    no_reserve = simulate(fault=True)
    reserve = simulate(fault=True, detector=True)

    rows = [summary("baseline", baseline), summary("wind", nominal)]
    rows.extend(summary(f"freq_{freq}", run) for freq, run in zip(frequencies, frequency_runs))
    rows.extend(summary(f"delay_{delay}", run) for delay, run in zip(delays, delay_runs))
    rows.extend([summary("fault_off", no_reserve), summary("fault_on", reserve)])
    with (RESULTS / "measurements.csv").open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerow(["mode", "failure_s", "max_x_m", "max_dz_m", "rms_angle_rad", "switch_s"])
        writer.writerows(rows)

    b = baseline[0]
    n = nominal[0]
    p = delay_runs[4][0]
    p = p[p[:, 0] <= 0.600001]  # Первые 0,6 с: изменение угла видно крупнее.
    save_graph("01_baseline.png", "Падение без контроллера", "Высота z, м",
               [(b[:, 0], b[:, 2], "Моторы выключены")])
    save_graph("02_perception.png", "Восприятие при задержке 50 мс", "Наклон, рад",
               [(p[:, 0], p[:, col], label) for col, label in
                [(3, "Истинный угол"), (4, "С шумом"), (5, "С шумом и задержкой")]])
    save_graph("03_frequency.png", "Влияние частоты управления", "Наклон, рад",
               [(run[0][:, 0], run[0][:, 3], f"{freq} Гц") for freq, run in zip(frequencies, frequency_runs)])
    save_graph("04_delay.png", "Влияние задержки при 500 Гц", "Наклон, рад",
               [(run[0][:, 0], run[0][:, 3], f"{delay} мс") for delay, run in zip(delays, delay_runs)])
    save_graph("05_wind.png", "Удержание высоты и положения при боковом ветре", "Координата, м",
               [(n[:, 0], n[:, 1], "Положение x"), (n[:, 0], n[:, 2], "Высота z")])
    # Сравниваем отклонение от заданной высоты на двух прогонах с шумом.
    off, on = no_reserve[0], reserve[0]
    save_graph("06_reserve.png", "Высота при отказе датчика угла", "Отклонение от 1,2 м, мм",
               [(off[:, 0], (off[:, 2] - HEIGHT) * 1000, "Без прогноза"),
                (on[:, 0], (on[:, 2] - HEIGHT) * 1000, "С прогнозом")], switch=reserve[2])
    print("Графики и измерения сохранены в", RESULTS)


if __name__ == "__main__":
    main()
