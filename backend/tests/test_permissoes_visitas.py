"""Regressões do feedback de 02/12: execução por quem faz a visita.

A matriz SQL é exercitada em SQLite com dados mínimos (as expressões EXISTS
são SQL comum). Os handlers são testados com ligações simuladas; a integração
PostgreSQL/PostGIS deve ser executada no ambiente Docker.
"""
import sqlite3
from datetime import date, datetime, timezone

import pytest
from fastapi import HTTPException

from app.routers import ocorrencias, voltas, voltas_execucao
from app.schemas import OcorrenciaCriar, VisitaHorariosReaisAtualizar, VoltaHorariosReaisAtualizar
from app.services.horarios_volta import VisitaAgendaItem
from app.services.permissoes_visitas import (
    MEMBRO_VISITA_SQL, MEMBRO_VOLTA_SQL, ESTADO_HORARIOS_SQL, ESTADO_OCORRENCIA_SQL,
    exigir_execucao_visita, exigir_execucao_volta, parametros_permissao,
)


def user(perfil="PROFISSIONAL_SAUDE", uid=11, geral=False):
    return {"id": uid, "perfil": perfil, "vista_geral": geral}


@pytest.fixture
def escala():
    conn = sqlite3.connect(":memory:")
    conn.executescript("""
        CREATE TABLE profissional (id integer, utilizador_id integer, ativo boolean);
        CREATE TABLE volta (id integer, equipa_id integer, estado text);
        CREATE TABLE visita (id integer, equipa_executante_id integer, estado text, volta_id integer);
        CREATE TABLE visita_participante (visita_id integer, profissional_id integer);
        CREATE TABLE volta_profissional (volta_id integer, profissional_id integer);
        INSERT INTO profissional VALUES (1,11,1),(2,12,1),(3,13,1),(4,14,0);
        INSERT INTO volta VALUES (10,1,'CONFIRMADA'),(20,2,'CONCLUIDA'),(30,1,'RASCUNHO');
        INSERT INTO volta_profissional VALUES (10,1),(10,2),(10,4),(20,3),(30,1);
        INSERT INTO visita VALUES (100,1,'PLANEADA',10),(101,1,'EM_CURSO',10),
            (102,2,'CONCLUIDA',20),(103,1,'CANCELADA',10),(104,1,'PLANEADA',30),
            (105,2,'PLANEADA',10),(106,1,'CONCLUIDA',10);
        INSERT INTO visita_participante VALUES (101,2),(102,3),(103,1);
    """)
    yield conn
    conn.close()


@pytest.mark.parametrize("visita,uid,perfil,esperado", [
    (100,11,"PROFISSIONAL_SAUDE",(1,1)),  # escala autorizada antes da execução
    (100,12,"PROFISSIONAL_SAUDE",(1,1)),
    (100,13,"PROFISSIONAL_SAUDE",(0,0)),  # outra equipa
    (100,14,"PROFISSIONAL_SAUDE",(0,0)),  # profissional inativo
    (100,11,"COORDENADOR",(0,0)),          # mesmo que seja profissional escalado
    (100,11,"ADMINISTRADOR",(0,0)),
    (101,11,"PROFISSIONAL_SAUDE",(0,0)),  # participante explícito tem precedência
    (101,12,"PROFISSIONAL_SAUDE",(1,1)),
    (102,13,"PROFISSIONAL_SAUDE",(1,0)),  # ocorrência após conclusão, sem editar horas
    (103,11,"PROFISSIONAL_SAUDE",(0,0)),  # cancelada
    (104,11,"PROFISSIONAL_SAUDE",(0,0)),  # rascunho
    (105,11,"PROFISSIONAL_SAUDE",(0,0)),  # equipa executante inconsistente
    (106,11,"PROFISSIONAL_SAUDE",(0,0)),  # concluída sem participantes: fail closed
])
def test_matriz_sql(escala, visita, uid, perfil, esperado):
    # Usa a mesma expressão SQL e parametrização das flags reais da API.
    expr = MEMBRO_VISITA_SQL.replace("%s", "?")
    sql = f"""SELECT (? AND {expr} AND ({ESTADO_OCORRENCIA_SQL})),
                     (? AND {expr} AND ({ESTADO_HORARIOS_SQL}))
              FROM visita vis JOIN volta v ON v.id = vis.volta_id WHERE vis.id = ?"""
    params = parametros_permissao(user(perfil, uid, True))
    assert escala.execute(sql, (*params, *params, visita)).fetchone() == esperado


def test_escala_volta_sql(escala):
    expr = MEMBRO_VOLTA_SQL.replace("%s", "?")
    for uid, expected in [(11,1),(12,1),(13,0),(14,0)]:
        assert escala.execute(f"SELECT {expr} FROM volta v WHERE id = 10", (uid,)).fetchone()[0] == expected


class Cursor:
    def __init__(self, value=None): self.value = value
    def fetchone(self): return self.value
    def fetchall(self): return self.value or []


class Conn:
    def __init__(self, *, membro=True, permitido=True, existe=True, pendentes=True, escalados=2):
        self.membro, self.permitido, self.existe, self.pendentes = membro, permitido, existe, pendentes
        self.escalados = escalados  # profissionais em volta_profissional
        self.participantes = 0
        self.queries = []
        self.commits = 0

    def execute(self, query, params=None):
        q = " ".join(query.split())
        self.queries.append((q, params))
        if "AS membro" in q and "AS estado_permite" in q:
            return Cursor({"membro": self.membro, "estado_permite": self.permitido} if self.existe else None)
        if "AS membro" in q:
            return Cursor({"membro": self.membro} if self.existe else None)
        if q.startswith("SELECT codigo, visibilidade_padrao"):
            return Cursor({"codigo": "NOTA_CLINICA", "visibilidade_padrao": "CLINICA"})
        if q.startswith("INSERT INTO ocorrencia"):
            return Cursor({"id": 88})
        if q.startswith("SELECT estado FROM volta"):
            return Cursor({"estado": "CONFIRMADA"})
        if "AS tem" in q:
            return Cursor({"tem": self.pendentes})
        if q.startswith("SELECT id, data, estado"):
            return Cursor({"id":10,"data":date(2026,12,2),"estado":"CONFIRMADA",
                "partida_prevista": DT0,"regresso_previsto":DT2,"partida_real":None,"regresso_real":None})
        if q.startswith("INSERT INTO visita_participante"):
            self.participantes += self.escalados
            return Cursor()
        if q.startswith("SELECT count(*) AS total"):
            return Cursor({"total": self.participantes})
        return Cursor()

    def commit(self): self.commits += 1
    def rollback(self): pass


DT0 = datetime(2026,12,2,9,30,tzinfo=timezone.utc)
DT1 = datetime(2026,12,2,9,35,tzinfo=timezone.utc)
DT2 = datetime(2026,12,2,10,0,tzinfo=timezone.utc)


def nota(**kw):
    return OcorrenciaCriar(**({"visita_id":100,"tipo_ocorrencia_id":4,"visibilidade":"CLINICA","texto":" Nota de teste "} | kw))


@pytest.mark.parametrize("perfil", ["COORDENADOR", "ADMINISTRADOR"])
@pytest.mark.parametrize("operacao", ["ocorrencia", "horas_visita", "horas_volta"])
def test_perfil_recusado_sem_escritas(perfil, operacao):
    conn = Conn()
    u = user(perfil, geral=True)
    with pytest.raises(HTTPException) as e:
        if operacao == "ocorrencia": ocorrencias.criar(nota(), conn=conn, utilizador=u)
        elif operacao == "horas_visita": voltas_execucao.registar_horarios_reais_visita(10,100,VisitaHorariosReaisAtualizar(inicio_real=DT0),conn=conn,utilizador=u)
        else: voltas_execucao.registar_horarios_reais_volta(10,VoltaHorariosReaisAtualizar(partida_real=DT0),conn=conn,utilizador=u)
    assert e.value.status_code == 403
    assert not conn.queries and conn.commits == 0


@pytest.mark.parametrize("operacao", ["ocorrencia", "horas_visita", "horas_volta"])
def test_outra_equipa_recusada(operacao):
    conn = Conn(membro=False)
    with pytest.raises(HTTPException) as e:
        if operacao == "ocorrencia": ocorrencias.criar(nota(),conn=conn,utilizador=user(uid=13))
        elif operacao == "horas_visita": voltas_execucao.registar_horarios_reais_visita(10,100,VisitaHorariosReaisAtualizar(inicio_real=DT0),conn=conn,utilizador=user(uid=13))
        else: voltas_execucao.registar_horarios_reais_volta(10,VoltaHorariosReaisAtualizar(partida_real=DT0),conn=conn,utilizador=user(uid=13))
    assert e.value.status_code == 403
    assert not any(q.startswith(("INSERT", "UPDATE")) for q,_ in conn.queries)
    assert conn.commits == 0


def test_visita_nao_pertence_a_volta():
    conn = Conn(existe=False)
    with pytest.raises(HTTPException) as e:
        exigir_execucao_visita(conn,user(),100,volta_id=999)
    assert e.value.status_code == 404
    assert conn.queries[0][1] == (11,100,999,999)


def test_estado_invalido():
    with pytest.raises(HTTPException) as e:
        exigir_execucao_visita(Conn(permitido=False),user(),100,ocorrencia=True)
    assert e.value.status_code == 409


def test_ocorrencia_autor_autenticado():
    conn = Conn()
    # autor_id fornecido pelo cliente é ignorado, nunca usado no INSERT.
    resultado = ocorrencias.criar(nota(autor_id=999),conn=conn,utilizador=user())
    assert resultado == {"id":88}
    params = next(p for q,p in conn.queries if q.startswith("INSERT INTO ocorrencia"))
    assert params == (None,100,4,"CLINICA","Nota de teste",None,11)
    assert conn.commits == 1


@pytest.mark.parametrize("alteracao", [{"texto":" "},{"visibilidade":"OPERACIONAL"},{"minutos_atraso":4},{"volta_id":10}])
def test_ocorrencia_invalida(alteracao):
    conn=Conn()
    with pytest.raises(HTTPException) as e: ocorrencias.criar(nota(**alteracao),conn=conn,utilizador=user())
    assert e.value.status_code == 400
    assert conn.commits == 0


def test_concluir_nao_fabrica_horas():
    conn=Conn(pendentes=True)
    with pytest.raises(HTTPException) as e: voltas.concluir(10,conn=conn,utilizador=user("COORDENADOR",geral=True))
    assert e.value.status_code == 409
    assert not any(q.startswith(("INSERT", "UPDATE")) for q,_ in conn.queries)


def test_concluir_so_atualiza_estado(monkeypatch):
    conn=Conn(pendentes=False)
    monkeypatch.setattr(voltas,"obter",lambda *args: {"id":10})
    assert voltas.concluir(10,conn=conn,utilizador=user("COORDENADOR",geral=True)) == {"id":10}
    escritas=[q for q,_ in conn.queries if q.startswith(("UPDATE","INSERT"))]
    assert escritas == ["UPDATE volta SET estado = 'CONCLUIDA' WHERE id = %s"]


def confirmar(registar, *alvo, schema, conn, **horas):
    # RF47: a primeira chamada só propõe; a segunda grava com o token recebido.
    previsao = registar(*alvo, schema(**horas), conn=conn, utilizador=user())
    assert conn.commits == 0
    assert not any(q.startswith(("INSERT", "UPDATE")) for q, _ in conn.queries)
    dados = schema(**horas, confirmar=True, token_previsao=previsao["token_previsao"])
    return registar(*alvo, dados, conn=conn, utilizador=user())


def test_horas_visita_autorizadas_e_auditadas(monkeypatch):
    conn=Conn()
    monkeypatch.setattr(voltas_execucao,"obter",lambda *args:{"id":10})
    monkeypatch.setattr(voltas_execucao,"carregar_visitas_para_ajuste",lambda *args:[VisitaAgendaItem(visita_id=100,paragem_ordem=1,estado="PLANEADA",inicio_previsto=DT0,fim_previsto=DT2)])
    assert confirmar(voltas_execucao.registar_horarios_reais_visita,10,100,schema=VisitaHorariosReaisAtualizar,conn=conn,inicio_real=DT0,fim_real=DT2) == {"id":10}
    assert any(q.startswith("UPDATE visita SET inicio_real") and p[2] == "CONCLUIDA" for q,p in conn.queries)
    assert any(q.startswith("INSERT INTO auditoria") and p[:3] == ("visita","100",11) for q,p in conn.queries)
    assert conn.commits == 1


def test_concluir_visita_sem_escala_devolve_409_sem_commit(monkeypatch):
    conn=Conn(escalados=0)
    monkeypatch.setattr(voltas_execucao,"carregar_visitas_para_ajuste",lambda *args:[VisitaAgendaItem(visita_id=100,paragem_ordem=1,estado="PLANEADA",inicio_previsto=DT0,fim_previsto=DT2)])
    with pytest.raises(HTTPException) as e:
        confirmar(voltas_execucao.registar_horarios_reais_visita,10,100,schema=VisitaHorariosReaisAtualizar,conn=conn,inicio_real=DT0,fim_real=DT2)
    assert e.value.status_code == 409
    assert "profissionais escalados" in e.value.detail
    assert conn.commits == 0


def test_horas_volta_autorizadas_e_auditadas(monkeypatch):
    conn=Conn()
    monkeypatch.setattr(voltas_execucao,"obter",lambda *args:{"id":10})
    monkeypatch.setattr(voltas_execucao,"carregar_visitas_para_ajuste",lambda *args:[])
    assert confirmar(voltas_execucao.registar_horarios_reais_volta,10,schema=VoltaHorariosReaisAtualizar,conn=conn,partida_real=DT0,regresso_real=DT2) == {"id":10}
    assert any(q.startswith("INSERT INTO auditoria") and p[:3] == ("volta","10",11) for q,p in conn.queries)
    assert conn.commits == 1


def test_rotas_http_negam_coordenador_e_perfil_sem_escala():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.db import get_conn
    from app.routers.auth import get_current_user

    app = FastAPI()
    app.include_router(ocorrencias.router, prefix="/api/v1")
    app.include_router(voltas.router, prefix="/api/v1")
    app.include_router(voltas_execucao.router, prefix="/api/v1")
    conn = Conn(membro=False)
    app.dependency_overrides[get_conn] = lambda: conn
    for u in (user("COORDENADOR",geral=True), user(uid=13)):
        app.dependency_overrides[get_current_user] = lambda: u
        with TestClient(app) as client:
            assert client.post("/api/v1/ocorrencias",json=nota().model_dump(mode="json")).status_code == 403
            assert client.put("/api/v1/voltas/10/visitas/100/horarios-reais",json={"inicio_real":DT0.isoformat()}).status_code == 403
            assert client.put("/api/v1/voltas/10/horarios-reais",json={"partida_real":DT0.isoformat()}).status_code == 403
    assert conn.commits == 0


@pytest.mark.parametrize("geral", [False, True])
def test_listagem_passagem_parametros(geral):
    class QueryConn:
        def execute(self, query, params):
            assert query.count("%s") == len(params)
            assert "pode_registar_ocorrencias" in query and "pode_registar_horarios" in query
            return Cursor([])
    assert voltas.listar_visitas(date(2026,12,1),date(2026,12,31),conn=QueryConn(),utilizador=user("COORDENADOR",geral=geral)) == []
