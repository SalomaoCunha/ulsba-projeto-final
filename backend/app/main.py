# Ponto de entrada da API: cria a app FastAPI, configura CORS e regista
# todos os routers (cada um sob o prefixo comum /api/v1).
import logging
import os

import psycopg
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.db import DATABASE_URL
from app.routers import auth, equipas, locais, niveis, ocorrencias, utentes, viaturas, voltas

app = FastAPI(title="ULSBA — Cuidados Domiciliários API")

# Origens do frontend permitidas em CORS: as de desenvolvimento local (Vite)
# estão sempre incluídas; ORIGENS_EXTRA permite acrescentar origens de
# produção/staging via variável de ambiente, sem precisar de alterar código.
ORIGENS_LOCAIS = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
]
ORIGENS_EXTRA = [o.strip().rstrip("/") for o in os.getenv("FRONTEND_ORIGINS", "").split(",") if o.strip()]

logger = logging.getLogger("ulsba.api")


# Um erro inesperado (500) era tratado pelo ServerErrorMiddleware do
# Starlette, que fica POR FORA do CORS: a resposta saía sem os cabeçalhos
# CORS, o browser bloqueava-a e o frontend mostrava "API em baixo" em vez do
# erro. Este middleware é registado ANTES do CORS (fica por dentro dele),
# apanha a exceção e devolve um 500 em JSON que já passa pelo CORS.
@app.middleware("http")
async def erros_inesperados_em_json(request: Request, call_next):
    try:
        return await call_next(request)
    except Exception:
        logger.exception("Erro inesperado em %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Erro inesperado no servidor. Tenta novamente; se persistir, avisa a equipa técnica."},
        )


app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGENS_LOCAIS + ORIGENS_EXTRA,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_private_network=True,
)


@app.get("/health")
def health():
    # Endpoint de verificação de vida: confirma que a app consegue mesmo
    # ligar-se à BD e que a extensão PostGIS está instalada (devolve a versão).
    # get_conn() é um generator pensado para o Depends() do FastAPI — chamá-lo
    # diretamente (`with get_conn() as conn`) não funciona como context manager.
    with psycopg.connect(DATABASE_URL) as conn:
        postgis = conn.execute("SELECT PostGIS_Version()").fetchone()[0]
    return {"status": "ok", "postgis": postgis}


# Registo dos routers de cada área funcional, todos sob /api/v1.
app.include_router(auth.router, prefix="/api/v1")
app.include_router(utentes.router, prefix="/api/v1")
app.include_router(equipas.router, prefix="/api/v1")
app.include_router(viaturas.router, prefix="/api/v1")
app.include_router(voltas.router, prefix="/api/v1")
app.include_router(locais.router, prefix="/api/v1")
app.include_router(niveis.router, prefix="/api/v1")
app.include_router(ocorrencias.router, prefix="/api/v1")