"""Contas opcionais para QA local do RF40. Não executar em produção.

Não modifica o seed, as migrações, os perfis de contas existentes, nem as
palavras-passe de contas já criadas. Gera palavras-passe aleatórias e
associa contas apenas a profissionais fictícios RF40 ainda sem conta.
"""
import argparse
import os
import secrets

import bcrypt
import psycopg
from psycopg.rows import dict_row


CONTAS = [
    ("visitas.coordenador@exemplo.invalid", "Coordenador QA Visitas", "COORDENADOR", None, None),
    ("visitas.equipa-a@exemplo.invalid", "Enf. Ana Silva", "PROFISSIONAL_SAUDE", "910 902 001", "A"),
    ("visitas.equipa-a-nao-escalado@exemplo.invalid", "Enf. Rui Pacheco", "PROFISSIONAL_SAUDE", "910 902 003", "A"),
    ("visitas.equipa-b@exemplo.invalid", "Enf. Marta Lopes", "PROFISSIONAL_SAUDE", "910 902 004", "B"),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sandbox", action="store_true", help="Confirma ambiente local com dados exclusivamente fictícios")
    args = parser.parse_args()
    if not args.sandbox:
        parser.error("Execute apenas em ambiente fictício, com --sandbox.")
    criadas = []
    existentes = []
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        marca = conn.execute("SELECT 1 FROM parametro_sistema WHERE chave = 'RF40_SEED_0001_BAIXO_ALENTEJO'").fetchone()
        if not marca:
            raise SystemExit("Seed RF40 não encontrado. Carregue o seed fictício antes de criar contas.")
        for email, nome, perfil, telefone, equipa in CONTAS:
            profissional = None
            if equipa:
                rows = conn.execute("""
                    SELECT p.id, p.utilizador_id FROM profissional p
                    JOIN equipa_membro em ON em.profissional_id = p.id AND em.valido_ate IS NULL
                    JOIN equipa e ON e.id = em.equipa_id
                    WHERE p.nome = %s AND p.contacto_telefonico = %s AND p.ativo AND e.codigo = %s
                """, (nome, telefone, equipa)).fetchall()
                if len(rows) != 1:
                    raise SystemExit(f"Profissional fictício {nome} não encontrado inequivocamente na equipa {equipa}.")
                profissional = rows[0]
            conta = conn.execute("SELECT id, perfil, ativo FROM utilizador WHERE lower(email) = lower(%s)", (email,)).fetchone()
            if conta:
                if conta["perfil"] != perfil or not conta["ativo"] or (profissional and profissional["utilizador_id"] != conta["id"]):
                    raise SystemExit(f"Conta {email} já existe com configuração diferente; nenhuma alteração foi aplicada.")
                existentes.append(email)
                continue
            if profissional and profissional["utilizador_id"] is not None:
                raise SystemExit(f"{nome} já possui conta. Utilize a conta existente, sem substituir a associação.")
            senha = secrets.token_urlsafe(18)
            hashed = bcrypt.hashpw(senha.encode(), bcrypt.gensalt()).decode()
            novo = conn.execute("""
                INSERT INTO utilizador(email, nome, perfil, password_hash, vista_geral, ativo)
                VALUES (%s, %s, %s, %s, %s, TRUE) RETURNING id
            """, (email, nome, perfil, hashed, perfil == "COORDENADOR")).fetchone()
            if profissional:
                cursor = conn.execute("UPDATE profissional SET utilizador_id = %s WHERE id = %s AND utilizador_id IS NULL", (novo["id"], profissional["id"]))
                if cursor.rowcount != 1:
                    raise RuntimeError("Associação alterada em simultâneo; operação cancelada.")
            criadas.append((email, senha, perfil))
    print("Contas de teste locais (não partilhar nem versionar estas credenciais):")
    for email, senha, perfil in criadas:
        print(f"{email} | {senha} | {perfil}")
    for email in existentes:
        print(f"{email} | já existe; palavra-passe preservada")


if __name__ == "__main__":
    main()
