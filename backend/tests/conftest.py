import os

# Os testes validam as regras de permissão completas (perfil + escala), que
# vão voltar a ser o comportamento por omissão quando os perfis estiverem
# definidos. Tem de ser definido antes de importar app.services.permissoes_visitas.
os.environ["EXIGIR_PERMISSOES_EXECUCAO"] = "1"

import pytest  # noqa: E402

from app.services import rotas_ors  # noqa: E402


@pytest.fixture(autouse=True)
def _cache_rotas_limpa():
    # A cache de rotas é global ao processo: sem isto, um teste podia receber
    # a rota que outro guardou e o mock do ORS deixava de ser chamado.
    rotas_ors.limpar_cache()
    yield
    rotas_ors.limpar_cache()
