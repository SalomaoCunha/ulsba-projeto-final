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
MAX_TENTATIVAS = 5
BLOQUEIO_MINUTOS = 5


def _get_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET")
    if not secret or not secret.strip():
        raise HTTPException(status_code=500, detail="JWT_SECRET não configurado")
    return secret

router = APIRouter(prefix="/auth", tags=["auth"])

def _criar_token(utilizador: dict) -> dict:
    payload = {
        "sub": str(utilizador["id"]),   # "sub" tem de ser string, é convenção do JWT
        "perfil": utilizador["perfil"],
        "exp": datetime.now(timezone.utc) + timedelta(minutes=JWT_EXPIRA_MINUTOS),
    }
    return {"access_token": jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM), "token_type": "bearer"}


def _registar_falha(conn, utilizador: dict) -> None:
    # Ao fim de MAX_TENTATIVAS seguidas a conta fica bloqueada uns minutos,
    # para não se poder experimentar passwords sem parar.
    tentativas = utilizador["tentativas_falhadas"] + 1
    bloquear = tentativas >= MAX_TENTATIVAS
    conn.execute(
        """
        UPDATE utilizador
        SET tentativas_falhadas = %s,
            bloqueado_ate = CASE WHEN %s THEN now() + make_interval(mins => %s) END
        WHERE id = %s
        """,
        (0 if bloquear else tentativas, bloquear, BLOQUEIO_MINUTOS, utilizador["id"]),
    )
    # A seguir vem um 401, e get_conn() desfaz o que não estiver gravado.
    conn.commit()


# POST /auth/login — valida email + password e devolve um JWT de acesso.
@router.post("/login", response_model=TokenResposta)
def login(dados: LoginDados, conn=Depends(get_conn, scope="function")):
    # lower() nos dois lados faz a comparação de email ser case-insensitive.
    # FOR UPDATE: tentativas em paralelo contam todas.
    utilizador = conn.execute(
        """
        SELECT id, password_hash, perfil, ativo, tentativas_falhadas,
               bloqueado_ate > now() AS bloqueado,
               ceil(extract(epoch FROM bloqueado_ate - now()) / 60)::integer AS minutos_em_falta
        FROM utilizador WHERE lower(email) = lower(%s)
        FOR UPDATE
        """,
        (dados.email,),
    ).fetchone()

    # Mesma mensagem genérica para "email não existe" e "conta inativa" —
    # não revelar qual delas falhou evita dar pistas a quem tenta adivinhar
    # contas válidas.
    if not utilizador or not utilizador["ativo"]:
        raise HTTPException(status_code=401, detail="Credenciais inválidas")

    if utilizador["bloqueado"]:
        minutos = utilizador["minutos_em_falta"]
        raise HTTPException(
            status_code=429,
            detail=(
                "Demasiadas tentativas falhadas. Tente novamente dentro de "
                f"{minutos} minuto{'s' if minutos != 1 else ''}."
            ),
        )

    # bcrypt.checkpw compara a password em texto com o hash guardado —
    # nunca se guarda nem se compara a password em claro.
    if not bcrypt.checkpw(dados.password.encode(), utilizador["password_hash"].encode()):
        _registar_falha(conn, utilizador)
        raise HTTPException(status_code=401, detail="Credenciais inválidas")

    conn.execute(
        """
        UPDATE utilizador SET tentativas_falhadas = 0, bloqueado_ate = NULL, ultimo_acesso_em = now()
        WHERE id = %s
        """,
        (utilizador["id"],),
    )
    return _criar_token(utilizador)


# Declara ao FastAPI onde se obtém o token (usado na doc /docs e para
# extrair o Bearer token do header Authorization em cada pedido).
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/login")

# Dependency de autenticação: descodifica e valida o JWT do pedido, depois
# confirma que o utilizador ainda existe e está ativo na BD (um JWT válido
# mas de um utilizador desativado entretanto não deve continuar a dar acesso).
# Devolve a linha do utilizador, que os routers recebem via
# Depends(get_current_user) e usam nomeadamente para "criado_por"/"autor_id".
def get_current_user(token: str = Depends(oauth2_scheme), conn=Depends(get_conn, scope="function")):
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


# POST /auth/renovar — troca um token ainda válido por outro com a duração
# completa. O frontend chama-o enquanto a pessoa está a usar a aplicação, para a
# sessão não acabar a meio de um registo.
@router.post("/renovar", response_model=TokenResposta)
def renovar(utilizador: dict = Depends(get_current_user)):
    return _criar_token(utilizador)
