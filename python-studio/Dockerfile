FROM node:24-bookworm-slim AS node
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends libseccomp2 && rm -rf /var/lib/apt/lists/*
COPY example/requirements.txt /opt/requirements.txt
RUN pip install --no-cache-dir -r /opt/requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends ruby php-cli lua5.4 perl openjdk-21-jdk-headless && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /opt
COPY runner.py trace_job.py ./
CMD ["python","-B","runner.py"]
