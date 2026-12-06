# Módulo central de acesso à base de dados: não há ORM, as queries são SQL
# direto (psycopg3), por isso este ficheiro só gere a ligação/sessão.
import os

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

# Lida em runtime a partir do ambiente (ver docker-compose) — não tem default
# propositadamente, para falhar de forma explícita se não estiver configurada.
DATABASE_URL = os.getenv("DATABASE_URL")


# Dependency do FastAPI: é um generator — o `yield` entrega a ligação ao
# endpoint e, quando o endpoint termina, a execução volta para aqui.
# row_factory=dict_row faz com que cada linha devolvida pelas queries seja um
# dict (chave = nome da coluna) em vez de um tuplo posicional.
#
# IMPORTANTE: usar sempre como Depends(get_conn, scope="function").
# Sem scope="function", o FastAPI só corre o código depois do `yield` (o
# COMMIT) DEPOIS de já ter enviado a resposta ao cliente. Como vários
# triggers da BD são DEFERRABLE INITIALLY DEFERRED (só validam no COMMIT —
# ex.: "tripulação excede lotação da viatura"), uma falha nessa altura era
# invisível: o cliente recebia 200 com os dados "novos" e a BD fazia rollback
# em silêncio. Com scope="function" o commit corre antes da resposta, e uma
# falha chega ao cliente como erro 400 com a mensagem da BD.
# Todos os usos (incluindo get_current_user) têm de ter o mesmo scope, para
# partilharem a mesma ligação dentro do pedido.
def get_conn():
    if not DATABASE_URL:
        raise HTTPException(status_code=500, detail="DATABASE_URL não definida")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        # Se o endpoint lançar uma exceção, ela é relançada no `yield` e o
        # `with` faz rollback — o commit abaixo só corre em caso de sucesso.
        yield conn
        try:
            conn.commit()
        except psycopg.Error as erro:
            conn.rollback()
            # A primeira linha da mensagem é a do RAISE EXCEPTION do trigger
            # (ex.: "Volta 23: tripulação excede lotação da viatura.").
            mensagem = str(erro).split("\n", 1)[0]
            raise HTTPException(status_code=400, detail=mensagem) from erro
