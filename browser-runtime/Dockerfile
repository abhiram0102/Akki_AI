FROM mcr.microsoft.com/playwright/python:v1.55.0-noble
RUN pip install --no-cache-dir playwright==1.55.0 aiohttp==3.12.15
USER pwuser
WORKDIR /opt/browser
COPY *.py *.html ./
CMD ["python","-u","server.py"]
