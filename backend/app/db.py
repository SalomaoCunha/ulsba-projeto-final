# Módulo central de acesso à base de dados: não há ORM, as queries são SQL
# direto (psycopg3), por isso este ficheiro só gere a ligação/sessão.
import os

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

from app.services.erros_bd import traduzir_erro

# Lida em runtime a partir do ambiente (ver docker-compose) — não tem default
# propositadamente, para falhar de forma explícita se não estiver configurada.
DATABASE_URL = os.getenv("DATABASE_URL")


# Dependency do FastAPI: uma ligação por pedido. O commit é feito quando o
# endpoint termina sem erros; se houver exceção, o `with` desfaz tudo.
# row_factory=dict_row devolve cada linha como dict (chave = nome da coluna).
#
# Usar sempre como Depends(get_conn, scope="function"): assim o código a seguir
# ao yield corre ANTES de a resposta ser enviada. Algumas regras da BD
# (triggers DEFERRABLE) só são verificadas no COMMIT; com o âmbito por omissão
# ("request") o cliente recebia "200, gravado" e a gravação falhava depois.
def get_conn():
    if not DATABASE_URL:
        raise HTTPException(status_code=500, detail="DATABASE_URL não definida")

    # prepare_threshold=None: compatível com o pooler do Supabase.
    with psycopg.connect(DATABASE_URL, row_factory=dict_row, prepare_threshold=None) as conn:
        yield conn
        try:
            conn.commit()
        except psycopg.Error as erro:
            conn.rollback()
            codigo, mensagem = traduzir_erro(erro)
            raise HTTPException(status_code=codigo, detail=mensagem) from erro
