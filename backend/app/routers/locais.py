# Router de gestão de locais (moradas/pontos geográficos). Um `local` é a
# entidade que guarda a morada e a coordenada; utentes e outras entidades
# associam-se a um local em vez de duplicarem morada/coordenada.
from fastapi import APIRouter, Depends, HTTPException
from psycopg.errors import (
    CheckViolation,
    ForeignKeyViolation,
    InvalidTextRepresentation,
    StringDataRightTruncation,
)

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import CoordenadasAtualizar, LocalCriar, LocalEditar, validar_coordenadas_portugal

router = APIRouter(prefix="/locais", tags=["locais"])


# GET /locais — lista locais ativos, com o nome do concelho já resolvido e
# lat/lng extraídos do ponto PostGIS.
@router.get("")
def listar(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
        SELECT l.id, l.tipo, l.nome, l.morada, l.localidade, c.nome AS concelho,
               ST_Y(l.geom::geometry) AS lat,
               ST_X(l.geom::geometry) AS lng
        FROM local l
        JOIN concelho c ON c.id = l.concelho_id
        WHERE l.ativo = true
        ORDER BY l.localidade, l.morada
    """
    return conn.execute(query).fetchall()


# GET /locais/concelhos — lista de concelhos para preencher o campo
# concelho_id ao criar/editar um local (dados de referência, praticamente
# estáticos).
@router.get("/concelhos")
def listar_concelhos(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    return conn.execute("SELECT id, nome FROM concelho ORDER BY nome").fetchall()


# POST /locais — cria um novo local. As coordenadas são opcionais nesta
# fase (podem ser definidas depois, ex. marcando no mapa, via
# PUT /locais/{id}/coordenadas).
@router.post("", status_code=201)
def criar(dados: LocalCriar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # A tabela `local` não tem coluna criado_por, por isso não passamos
    # utilizador["id"] para o INSERT (só serve para exigir autenticação).
    if (dados.lat is None) != (dados.lng is None):
        raise HTTPException(
            status_code=400,
            detail="Indica latitude e longitude em conjunto (não apenas uma delas).",
        )

    # ck_local_origem_coordenadas exige que geom e origem_coordenadas sejam
    # ambos nulos ou ambos preenchidos — por isso têm de ser decididos juntos.
    tem_coordenadas = dados.lat is not None and dados.lng is not None

    if tem_coordenadas:
        validar_coordenadas_portugal(dados.lat, dados.lng)
        # ST_MakePoint(x, y) = (longitude, latitude) — ordem inversa à
        # intuitiva de "lat, lng".
        geom_sql = "ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography"
        parametros_geom = [dados.lng, dados.lat]
        origem = "MARCADA_NO_MAPA"
    else:
        geom_sql = "NULL"
        parametros_geom = []
        origem = None

    query = f"""
        INSERT INTO local (tipo, nome, morada, codigo_postal, localidade,
                            concelho_id, contacto_telefonico, geom, origem_coordenadas)
        VALUES (%s, %s, %s, %s, %s, %s, %s, {geom_sql}, %s)
        RETURNING id
    """

    parametros = [
        dados.tipo,
        dados.nome,
        dados.morada,
        dados.codigo_postal,
        dados.localidade,
        dados.concelho_id,
        dados.contacto_telefonico,
        *parametros_geom,
        origem,
    ]

    local_id = _executar_com_erros_claros(conn, query, parametros)["id"]
    return {"id": local_id}


# Executa um INSERT/UPDATE de local e traduz cada regra da BD violada num 400
# com mensagem clara, em vez de 500 (partilhado entre criar e editar).
def _executar_com_erros_claros(conn, query: str, parametros):
    try:
        return conn.execute(query, parametros).fetchone()
    except CheckViolation as erro:
        restricao = erro.diag.constraint_name
        if restricao == "ck_local_codigo_postal":
            detalhe = "O código postal tem de ter o formato 0000-000."
        elif restricao == "ck_local_nome_obrigatorio":
            detalhe = "Indica o nome do local (obrigatório para lares, unidades e base)."
        else:
            detalhe = "Dados do local inválidos."
        raise HTTPException(status_code=400, detail=detalhe) from erro
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Concelho inválido.") from erro
    except InvalidTextRepresentation as erro:
        raise HTTPException(status_code=400, detail="Tipo de local inválido.") from erro
    except StringDataRightTruncation as erro:
        raise HTTPException(
            status_code=400,
            detail="Um dos campos do local é demasiado longo (morada, localidade, nome ou contacto).",
        ) from erro


# GET /locais/{local_id} — dados completos de um local para o formulário de
# correção (RF06), incluindo quantos utentes o partilham.
@router.get("/{local_id}")
def obter(local_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    local = conn.execute(
        """
        SELECT l.id, l.tipo, l.nome, l.morada, l.codigo_postal, l.localidade,
               l.concelho_id, c.nome AS concelho, l.contacto_telefonico,
               ST_Y(l.geom::geometry) AS lat,
               ST_X(l.geom::geometry) AS lng,
               (SELECT count(*) FROM utente u WHERE u.local_id = l.id) AS total_utentes
        FROM local l
        JOIN concelho c ON c.id = l.concelho_id
        WHERE l.id = %s AND l.ativo = true
        """,
        (local_id,),
    ).fetchone()
    if local is None:
        raise HTTPException(status_code=404, detail="Local não encontrado")
    return local


# PUT /locais/{local_id} — corrige a morada/dados de um local existente
# (RF06: "alterar a morada ou as coordenadas do local reflete-se em todos os
# utentes desse local"). Para um utente que MUDOU de casa usa-se antes
# PUT /utentes/{id}/local, que não mexe no local antigo.
@router.put("/{local_id}")
def editar(
    local_id: int,
    dados: LocalEditar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    atual = conn.execute(
        "SELECT tipo FROM local WHERE id = %s AND ativo = true FOR UPDATE", (local_id,)
    ).fetchone()
    if atual is None:
        raise HTTPException(status_code=404, detail="Local não encontrado")

    # A base de partida das voltas e a morada de utentes são papéis
    # diferentes: não se transforma uma na outra por edição.
    if (atual["tipo"] == "BASE") != (dados.tipo == "BASE"):
        raise HTTPException(
            status_code=400,
            detail="Não é possível transformar a base num local de utentes (nem o contrário).",
        )

    if not dados.morada.strip() or not dados.localidade.strip():
        raise HTTPException(status_code=400, detail="Indica a morada e a localidade.")

    if (dados.lat is None) != (dados.lng is None):
        raise HTTPException(
            status_code=400,
            detail="Indica latitude e longitude em conjunto (não apenas uma delas).",
        )

    if dados.lat is not None:
        validar_coordenadas_portugal(dados.lat, dados.lng)
        geom_sql = """,
            geom = ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
            origem_coordenadas = 'MARCADA_NO_MAPA'"""
        parametros_geom = [dados.lng, dados.lat]
    else:
        geom_sql = ""
        parametros_geom = []

    query = f"""
        UPDATE local
        SET tipo = %s, nome = %s, morada = %s, codigo_postal = %s, localidade = %s,
            concelho_id = %s, contacto_telefonico = %s{geom_sql}
        WHERE id = %s
        RETURNING id
    """
    parametros = [
        dados.tipo,
        (dados.nome or "").strip() or None,
        dados.morada.strip(),
        (dados.codigo_postal or "").strip() or None,
        dados.localidade.strip(),
        dados.concelho_id,
        (dados.contacto_telefonico or "").strip() or None,
        *parametros_geom,
        local_id,
    ]
    _executar_com_erros_claros(conn, query, parametros)
    return obter(local_id, conn, utilizador)


# PUT /locais/{local_id}/coordenadas — define/corrige a coordenada de um
# local já existente (ex. depois de marcar a localização exata no mapa).
@router.put("/{local_id}/coordenadas")
def atualizar_coordenadas(
    local_id: int,
    dados: CoordenadasAtualizar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    validar_coordenadas_portugal(dados.lat, dados.lng)

    cursor = conn.execute(
        """
        UPDATE local
        SET geom = ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
            origem_coordenadas = 'MARCADA_NO_MAPA'
        WHERE id = %s AND ativo = true
        """,
        (dados.lng, dados.lat, local_id),
    )

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Local não encontrado")

    return {"id": local_id, "lat": dados.lat, "lng": dados.lng}