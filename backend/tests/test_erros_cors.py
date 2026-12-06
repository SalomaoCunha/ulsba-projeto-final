# Um erro inesperado tem de chegar ao browser como JSON e com cabeçalhos CORS
# (senão o frontend mostra "API em baixo" em vez da mensagem de erro).
from fastapi.testclient import TestClient

from app.main import app


@app.get("/_teste_erro_inesperado")
def _rebenta():
    raise RuntimeError("falha simulada")


def test_erro_500_devolve_json_com_cors():
    cliente = TestClient(app, raise_server_exceptions=False)
    resposta = cliente.get("/_teste_erro_inesperado", headers={"Origin": "http://localhost:5173"})

    assert resposta.status_code == 500
    assert resposta.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert "Erro inesperado" in resposta.json()["detail"]
