FROM node:22-bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    VIRTUAL_ENV=/opt/echotype-venv \
    ECHOTYPE_PYTHON=/opt/echotype-venv/bin/python \
    PATH="/opt/echotype-venv/bin:${PATH}"

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv python3-dev build-essential \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libcups2 libdrm2 \
      libgbm1 libgtk-3-0 libnss3 libx11-xcb1 libxcomposite1 \
      libxdamage1 libxfixes3 libxkbcommon0 libxrandr2 libxss1 \
      libxtst6 libsndfile1 ffmpeg \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv "$VIRTUAL_ENV"

WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci

COPY requirements.txt ./requirements.txt
RUN python -m pip install --no-cache-dir -r requirements.txt

COPY . .

CMD ["bash", "-lc", "npm run start -- --no-sandbox"]
