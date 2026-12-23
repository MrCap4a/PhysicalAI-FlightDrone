FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    MUJOCO_GL=disable \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    HOME=/tmp

WORKDIR /app

# Keep the expensive dependency layer independent of application sources.
COPY requirements-web.txt .
RUN python -m pip install --only-binary=:all: -r requirements-web.txt \
    && python -m pip check \
    && python -c "import mujoco, numpy, fastapi, uvicorn, websockets"

COPY --chown=10001:10001 lab_core.py web_app.py drone.xml ./
COPY --chown=10001:10001 web/ ./web/

# No compiler, notebook, plotting package, GPU or server-side renderer required.
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
    CMD ["python","-c","import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=2).close()"]

CMD ["python","-m","uvicorn","web_app:app","--host","0.0.0.0","--port","8080","--workers","1","--ws","websockets","--ws-max-size","65536","--ws-ping-interval","20","--ws-ping-timeout","20","--timeout-keep-alive","5","--no-access-log"]
