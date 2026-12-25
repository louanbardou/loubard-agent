# Bac à sable des outils de l'agent : tout ce que le modèle exécute tourne ici, jamais sur l'hôte.
FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      pandoc libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz0b fonts-dejavu fonts-liberation fonts-noto-core \
      curl git jq unzip zip ca-certificates nodejs npm ripgrep file imagemagick ffmpeg \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir weasyprint markdown pandas numpy matplotlib requests beautifulsoup4 lxml \
      python-docx openpyxl reportlab pillow pypdf scipy pikepdf
RUN useradd -m -u 1500 agent && mkdir -p /workspace && chown agent /workspace
USER agent
WORKDIR /workspace
ENV HOME=/home/agent PATH=/home/agent/.local/bin:$PATH
