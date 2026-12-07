import os

# Os testes validam as regras de permissão completas (perfil + escala), que
# vão voltar a ser o comportamento por omissão quando os perfis estiverem
# definidos. Tem de ser definido antes de importar app.services.permissoes_visitas.
os.environ["EXIGIR_PERMISSOES_EXECUCAO"] = "1"
