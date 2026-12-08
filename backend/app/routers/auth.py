# Router de autenticação: login com email/password e emissão/validação de
# JWT. get_current_user é a dependency usada por todos os outros routers
# para exigir autenticação (Depends(get_current_user)).
import os
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.schemas import LoginDados, TokenResposta, UtilizadorAtual

from fastapi.security import OAuth2PasswordBearer

JWT_ALGORITHM = "HS256"
JWT_EXPIRA_MINUTOS = 60


def _get_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET")
    if not secret or not secret.strip():
        raise HTTPException(status_code=500, detail="JWT_SECRET não configurado")
    return secret

router = APIRouter(prefix="/auth", tags=["auth"])

# POST /auth/login — valida email + password e devolve um JWT de acesso.
@router.post("/login", response_model=TokenResposta)
def login(dados: LoginDados, conn=Depends(get_conn)):
    query = """
        SELECT id, password_hash, perfil, ativo FROM utilizador WHERE lower(email) = lower(%s)
    """

    # lower() nos dois lados faz a comparação de email ser case-insensitive.
    utilizador = conn.execute(query, (dados.email,)).fetchone()

    # Mesma mensagem genérica para "email não existe" e "conta inativa" —
    # não revelar qual delas falhou evita dar pistas a quem tenta adivinhar
    # contas válidas.
    if not utilizador or utilizador["ativo"] == False:
        raise HTTPException(status_code=401, detail="Credenciais inválidas")

    # bcrypt.checkpw compara a password em texto com o hash guardado —
    # nunca se guarda nem se compara a password em claro.
    senha_correta = bcrypt.checkpw(dados.password.encode(), utilizador["password_hash"].encode())

    if not senha_correta:
        raise HTTPException(status_code=401, detail="Credenciais inválidas")


    payload = {
        "sub": str(utilizador["id"]),   # "sub" tem de ser string, é convenção do JWT
        "perfil": utilizador["perfil"],
        "exp": datetime.now(timezone.utc) + timedelta(minutes=JWT_EXPIRA_MINUTOS),
    }


    token = jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)

   
    return {"access_token": token, "token_type": "bearer"}

# Declara ao FastAPI onde se obtém o token (usado na doc /docs e para
# extrair o Bearer token do header Authorization em cada pedido).
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/login")

# Dependency de autenticação: descodifica e valida o JWT do pedido, depois
# confirma que o utilizador ainda existe e está ativo na BD (um JWT válido
# mas de um utilizador desativado entretanto não deve continuar a dar acesso).
# Devolve a linha do utilizador, que os routers recebem via
# Depends(get_current_user) e usam nomeadamente para "criado_por"/"autor_id".
def get_current_user(token: str = Depends(oauth2_scheme), conn=Depends(get_conn)):
    try:
        payload = jwt.decode(
            token,
            _get_jwt_secret(),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "exp"]},
        )
        utilizador_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Token inválido ou expirado")

    query = """
        SELECT id, nome, perfil, ativo, vista_geral FROM utilizador WHERE id = %s
    """

    utilizador_check = conn.execute(query, (utilizador_id,)).fetchone()

    if not utilizador_check or not utilizador_check["ativo"]:
        raise HTTPException(status_code=401, detail="Utilizador inválido ou inativo")

    return utilizador_check


# GET /auth/me — devolve os dados do utilizador autenticado (usado pelo
# frontend para saber quem está logado e o seu perfil/permissões).
@router.get("/me", response_model=UtilizadorAtual)
def eu(utilizador: dict = Depends(get_current_user)):
    return utilizador


