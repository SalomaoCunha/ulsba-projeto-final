"""Regressão: remover/desativar um profissional não pode deixar voltas com
uma escala obsoleta (RASCUNHO) nem crashar ao tentar fechar uma pertença à
equipa que ainda cobre uma volta já confirmada/em curso.

Cobre dois pontos de entrada que partilham a mesma causa raiz:
- eliminar_profissional (DELETE /equipas/profissionais/{id})
- _sincronizar_membros (usada por POST /equipas e PUT /equipas/{id})
"""
from contextlib import nullcontext
from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.routers import equipas
from app.schemas import FuncaoProfissionalCriar, ProfissionalCriarEditar


class Cursor:
    def __init__(self, value=None):
        self.value = value
        self.rowcount = 1

    def fetchone(self):
        return self.value

    def fetchall(self):
        return self.value or []


class ConnFicticia:
    def __init__(self, *, profissional_existe=True, membros_atuais=None, bloqueado=False):
        self.queries = []
        self.profissional_existe = profissional_existe
        self.membros_atuais = membros_atuais if membros_atuais is not None else set()
        self.bloqueado = bloqueado

    def transaction(self):
        return nullcontext()

    def execute(self, query, params=None):
        texto = " ".join(query.split()).upper()
        self.queries.append((texto, params))

        if texto.startswith("SELECT ID FROM PROFISSIONAL WHERE ID"):
            return Cursor({"id": 1} if self.profissional_existe else None)
        if "SELECT DISTINCT V.ID, V.DATA" in texto:
            if self.bloqueado:
                return Cursor([{"id": 99, "data": date(2026, 12, 10)}])
            return Cursor([])
        if texto.startswith("SELECT PROFISSIONAL_ID FROM EQUIPA_MEMBRO"):
            return Cursor([{"profissional_id": pid} for pid in self.membros_atuais])
        if texto.startswith("SELECT ID FROM PROFISSIONAL WHERE ATIVO"):
            ids = params[0] if params else []
            return Cursor([{"id": i} for i in ids])
        return Cursor()


# --- eliminar_profissional (soft delete) ------------------------------------

def test_eliminar_profissional_bloqueia_se_escalado_em_volta_confirmada():
    conn = ConnFicticia(bloqueado=True)
    with pytest.raises(HTTPException) as exc:
        equipas.eliminar_profissional(5, conn=conn, utilizador={"id": 1})

    assert exc.value.status_code == 409
    assert "confirmada" in exc.value.detail.lower()
    # Nada foi alterado: a transação nunca chegou a começar.
    assert not any(texto.startswith("UPDATE PROFISSIONAL") for texto, _ in conn.queries)
    assert not any(texto.startswith("UPDATE EQUIPA_MEMBRO") for texto, _ in conn.queries)


def test_eliminar_profissional_404_quando_nao_existe():
    conn = ConnFicticia(profissional_existe=False)
    with pytest.raises(HTTPException) as exc:
        equipas.eliminar_profissional(5, conn=conn, utilizador={"id": 1})
    assert exc.value.status_code == 404


def test_eliminar_profissional_limpa_rascunhos_quando_nao_bloqueado():
    conn = ConnFicticia(bloqueado=False)
    resultado = equipas.eliminar_profissional(5, conn=conn, utilizador={"id": 1})

    assert resultado == {"id": 5, "desativado": True}
    textos = [texto for texto, _ in conn.queries]
    assert any(t.startswith("UPDATE PROFISSIONAL SET ATIVO = FALSE") for t in textos)
    assert any(t.startswith("UPDATE EQUIPA_MEMBRO") for t in textos)
    assert any(t.startswith("DELETE FROM VISITA_PARTICIPANTE") for t in textos)
    assert any(t.startswith("DELETE FROM VOLTA_PROFISSIONAL") for t in textos)
    # Desativação é global (não filtrada a uma única equipa).
    delete_volta_profissional = next(t for t in textos if t.startswith("DELETE FROM VOLTA_PROFISSIONAL"))
    assert "EQUIPA_ID" not in delete_volta_profissional


# --- _sincronizar_membros (criar/editar equipa) ------------------------------

def test_sincronizar_membros_bloqueia_remocao_se_volta_confirmada_da_equipa():
    conn = ConnFicticia(membros_atuais={1, 2, 3}, bloqueado=True)
    with pytest.raises(HTTPException) as exc:
        equipas._sincronizar_membros(7, [1, 2], conn)  # remove o 3

    assert exc.value.status_code == 409
    assert not any(texto.startswith("UPDATE EQUIPA_MEMBRO") for texto, _ in conn.queries)


def test_sincronizar_membros_remove_e_limpa_rascunhos_restrito_a_equipa():
    conn = ConnFicticia(membros_atuais={1, 2, 3, 4}, bloqueado=False)
    equipas._sincronizar_membros(7, [1, 2, 3], conn)  # remove o 4

    textos = [texto for texto, _ in conn.queries]
    assert any(t.startswith("UPDATE EQUIPA_MEMBRO") for t in textos)
    delete_visita_participante = next(t for t in textos if t.startswith("DELETE FROM VISITA_PARTICIPANTE"))
    delete_volta_profissional = next(t for t in textos if t.startswith("DELETE FROM VOLTA_PROFISSIONAL"))
    # Ao contrário da desativação global, aqui a limpeza tem de ficar restrita
    # à equipa em questão — outra equipa de que o profissional continue
    # membro não pode perder a sua escala.
    assert "V.EQUIPA_ID = %(EQUIPA_ID)S" in delete_visita_participante
    assert "V.EQUIPA_ID = %(EQUIPA_ID)S" in delete_volta_profissional


def test_sincronizar_membros_sem_remocao_nao_toca_em_voltas():
    conn = ConnFicticia(membros_atuais={1, 2}, bloqueado=False)
    equipas._sincronizar_membros(7, [1, 2, 3], conn)  # só adiciona o 3

    textos = [texto for texto, _ in conn.queries]
    assert not any(t.startswith("DELETE FROM VOLTA_PROFISSIONAL") for t in textos)
    assert not any(t.startswith("UPDATE EQUIPA_MEMBRO") for t in textos)


def test_sincronizar_membros_rejeita_duplicados():
    conn = ConnFicticia()
    with pytest.raises(HTTPException) as exc:
        equipas._sincronizar_membros(7, [1, 1, 2], conn)
    assert exc.value.status_code == 400


# --- Nome/designação em branco (min_length=1 sozinho aceitava espaços) ------

def test_profissional_nome_em_branco_rejeitado():
    with pytest.raises(ValidationError):
        ProfissionalCriarEditar(nome="   ", funcao_id=1)


def test_profissional_nome_e_normalizado():
    dados = ProfissionalCriarEditar(nome="  Ana Rita  ", funcao_id=1)
    assert dados.nome == "Ana Rita"


def test_funcao_designacao_em_branco_rejeitada():
    with pytest.raises(ValidationError):
        FuncaoProfissionalCriar(designacao="   ")
