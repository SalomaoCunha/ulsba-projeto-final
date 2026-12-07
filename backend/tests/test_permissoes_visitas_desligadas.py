"""Modo temporário sem perfis definidos: qualquer utilizador autenticado regista.

Recarrega o módulo com EXIGIR_PERMISSOES_EXECUCAO=0 e repõe-no no fim, para
não afetar os restantes testes (que correm com a restrição ligada).
"""
import importlib
import sqlite3

import pytest

from app.services import permissoes_visitas


@pytest.fixture
def modulo_desligado(monkeypatch):
    monkeypatch.setenv("EXIGIR_PERMISSOES_EXECUCAO", "0")
    modulo = importlib.reload(permissoes_visitas)
    yield modulo
    monkeypatch.setenv("EXIGIR_PERMISSOES_EXECUCAO", "1")
    importlib.reload(permissoes_visitas)


class _Conn:
    def __init__(self, linha):
        self.linha = linha
        self.queries = []

    def execute(self, query, params):
        self.queries.append((query, params))
        linha = self.linha

        class _Cursor:
            def fetchone(self):
                return linha

        return _Cursor()


@pytest.mark.parametrize("perfil", ["COORDENADOR", "ADMINISTRADOR", "PROFISSIONAL_SAUDE"])
def test_qualquer_perfil_pode_registar(modulo_desligado, perfil):
    utilizador = {"id": 1, "perfil": perfil, "vista_geral": True}
    assert modulo_desligado.parametros_permissao(utilizador) == (True, 1)
    modulo_desligado.exigir_perfil_execucao(utilizador)  # não levanta
    modulo_desligado.exigir_execucao_volta(_Conn({"membro": True}), utilizador, 10)


def test_expressao_membro_e_sempre_verdadeira_com_um_placeholder(modulo_desligado):
    for expr in (modulo_desligado.MEMBRO_VISITA_SQL, modulo_desligado.MEMBRO_VOLTA_SQL):
        assert expr.count("%s") == 1  # mantém a ordem dos parâmetros nas queries
        conn = sqlite3.connect(":memory:")
        sql = expr.replace("%s", "?").replace("::integer", "")
        assert conn.execute(f"SELECT {sql}", (99,)).fetchone()[0] == 1


def test_leitura_continua_a_usar_a_escala_real(modulo_desligado):
    assert "volta_profissional" in modulo_desligado.LEITURA_VOLTA_SQL
    assert "visita_participante" in modulo_desligado.LEITURA_VISITA_SQL


def test_estado_continua_a_ser_validado(modulo_desligado):
    from fastapi import HTTPException

    utilizador = {"id": 1, "perfil": "COORDENADOR", "vista_geral": True}
    with pytest.raises(HTTPException) as erro:
        modulo_desligado.exigir_execucao_visita(
            _Conn({"membro": True, "estado_permite": False}), utilizador, 100
        )
    assert erro.value.status_code == 409
