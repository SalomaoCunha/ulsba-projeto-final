# API: endpoints principais

Prefixo: `/api/v1` (exceto `/health`). Formato: JSON.
Autenticação: JWT no cabeçalho `Authorization: Bearer <token>`.
Documentação interativa gerada automaticamente: `http://localhost:8000/docs`.

Perfis existentes (`perfil_utilizador`): `COORDENADOR`, `PROFISSIONAL_SAUDE`, `ADMINISTRADOR`.
Um coordenador pode ainda ter `vista_geral = true` (RF49), dando-lhe acesso a
todas as equipas em vez de só às suas.

> **Autorização:** o registo de ocorrências e horários reais é agora protegido
> por perfil e pela escala/participantes efetivos da visita/volta. `vista_geral`
> permite consultar, não autoriza estes registos. A leitura de ocorrências e
> o detalhe/listagem das voltas/visitas respeitam o âmbito por equipa; o
> administrador não recebe ocorrências clínicas. A revisão integral das
> permissões dos restantes módulos continua em aberto; a coluna "Perfis"
> não deve ser interpretada como prova de implementação neles.

> Nomes de campos e tabelas devem coincidir com o modelo de dados
> (ver `docs/modelo-dados.md`).

## Erros

As respostas de erro trazem `detail` em português. As recusas da base de dados
são traduzidas num só sítio (`app/services/erros_bd.py`) e os campos inválidos
(422) em `app/services/erros_validacao.py`. O commit é feito antes de a resposta
ser enviada (`Depends(get_conn, scope="function")`): um 200 quer dizer que ficou
mesmo gravado.

## Autenticação

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| POST | /auth/login | Login, devolve token JWT (60 min). Ao fim de 5 falhas seguidas a conta fica bloqueada 5 min (429) | público |
| POST | /auth/renovar | Troca um token ainda válido por outro com a duração completa | todos |
| GET | /auth/me | Utilizador autenticado, perfil e `vista_geral` | todos |

## Utentes

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /utentes | Lista com filtros opcionais `nome`, `numero`. Exclui utentes com `estado=INATIVO` por omissão (RF03/RF07) | todos |
| GET | /utentes/{id} | Ficha completa do utente (inclui inativos, para consulta de histórico). Fica registado em `auditoria` quem a abriu (RNF04) | todos |
| POST | /utentes | Criar utente | coordenador, admin |
| PUT | /utentes/{id} | Editar dados da ficha (nome, contacto, situação clínica, notas) | coordenador, admin |
| PUT | /utentes/{id}/coordenadas | Corrigir manualmente lat/lng do utente (ex. a partir do ecrã de Mapa). Recalcula a rota das voltas por concluir que passam por esse local, sem mudar as horas das visitas | coordenador, admin |
| POST | /utentes/{id}/prioridade | Registar nova avaliação de prioridade/urgência | coordenador, enfermeiro |
| GET | /utentes/{id}/historico-prioridade | Histórico de avaliações de prioridade | todos |
| POST | /utentes/{id}/complexidade | Registar nova avaliação de complexidade (IDC-Pal) | coordenador, enfermeiro |
| GET | /utentes/{id}/historico-complexidade | Histórico de avaliações de complexidade | todos |
| POST | /utentes/{id}/equipa | Atribuir equipa responsável (fecha o período anterior automaticamente) | coordenador |
| GET | /utentes/{id}/historico-equipa | Histórico de equipas responsáveis | todos |
| GET | /utentes/{id}/visitas-marcadas | Visitas por fazer do utente, de hoje em diante (aviso antes de inativar) | todos |
| PUT | /utentes/{id}/ativar | Passar o utente de REFERENCIADO a ATIVO, com motivo e data | coordenador, admin |
| PUT | /utentes/{id}/inativar | Marcar utente como inativo, com motivo e data (RF03, RF07). 400 se já estiver inativo. Com visitas marcadas devolve 409, a não ser que venha `cancelar_visitas: true`, que as cancela | coordenador, admin |

## Locais

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /locais | Lista locais ativos (id, tipo, nome, morada, localidade, concelho, lat/lng) | todos |
| GET | /locais/concelhos | Lista concelhos (id, nome) para criar locais | todos |
| POST | /locais | Criar local (morada + concelho; coordenadas opcionais, fornecidas pelo cliente, sem geocoding externo) | coordenador, admin |
| PUT | /locais/{id}/coordenadas | Definir/corrigir a coordenada de um local já existente (ex. ao marcar no mapa) | coordenador, admin |

## Equipas

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /equipas | Lista equipas visíveis ao utilizador autenticado, com membros atuais. Sem `vista_geral`, mostra só as do utilizador (RF49) | todos |
| GET | /equipas/profissionais | Lista profissionais disponíveis para compor equipas | todos |
| POST | /equipas | Criar equipa com código, designação opcional e membros | coordenador, admin |
| PUT | /equipas/{id} | Atualizar código, designação e composição da equipa | coordenador, admin |
| DELETE | /equipas/{id} | Apagar a equipa; se tiver histórico associado (membros, utentes ou voltas), desativa (`ativa=false`) em vez de apagar | coordenador, admin |
| GET | /equipas/funcoes | Lista funções clínicas ativas (médico, enfermeiro, ...) para o seletor de profissional | todos |
| POST | /equipas/funcoes | Criar uma nova função clínica (ex.: psicólogo, fisioterapeuta) | coordenador, admin |
| POST | /equipas/profissionais | Criar um novo profissional de raiz (nome, função clínica, contacto) | coordenador, admin |
| PUT | /equipas/profissionais/{id} | Atualizar nome, função clínica e/ou contacto de um profissional existente | coordenador, admin |
| DELETE | /equipas/profissionais/{id} | Desativar um profissional (remoção lógica) e terminar a sua pertença a qualquer equipa atual, preservando o histórico de visitas/voltas | coordenador, admin |

## Níveis (referência)

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /niveis/urgencia | Lista níveis de urgência ativos (id, codigo, designacao, cor_hex, ordem) | todos |
| GET | /niveis/complexidade | Lista níveis de complexidade ativos (id, codigo, designacao, ordem) | todos |

Servem para o frontend converter o texto mostrado ao utilizador (ex.: "Urgente
0 dias") no `id` real que `POST /utentes/{id}/prioridade` e
`.../complexidade` exigem.

## Viaturas

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /viaturas | Listar viaturas (matrícula, autonomia e estado; não inclui equipa associada) | todos |
| POST | /viaturas | Criar viatura | coordenador, admin |
| PUT | /viaturas/{id} | Editar viatura (matrícula, modelo, combustível, autonomia, lugares e estado; sem equipa) | coordenador, admin |
| DELETE | /viaturas/{id} | Apagar a viatura; se tiver voltas associadas, marca `estado=INATIVA` em vez de apagar | coordenador, admin |
| GET | /viaturas/bloqueios | Listar bloqueios/impedimentos, filtros opcionais `viatura_id`, `data_inicio`, `data_fim` | todos |
| POST | /viaturas/{id}/bloqueios | Registar um bloqueio por intervalo de dias (manutenção ou indisponibilidade pontual) | coordenador, admin |
| DELETE | /viaturas/bloqueios/{id} | Remover um bloqueio | coordenador, admin |

Uma viatura não tem equipa fixa: `equipa.viatura_habitual_id` foi removido
pela migração `0010`. Os payloads de `POST/PUT /viaturas` não incluem
`equipa_codigo` (o campo antigo é rejeitado com HTTP 422).
A viatura é escolhida de forma independente ao criar a volta (`POST /voltas`,
`viatura_id`). As visitas pertencem às paragens da volta e usam a viatura dessa
volta; não existe `visita.viatura_id` independente nesta versão.

O backend verifica também a operacionalidade e os bloqueios por data
em `POST /voltas` e `PUT /voltas/{id}/confirmar`. A conclusão direta de um
rascunho deixou de ser permitida. A interface (`PainelConstrucaoRota`) apresenta igualmente a
disponibilidade, independentemente da equipa selecionada. As restrições de
sobreposição entre voltas continuam a ser impostas pela BD na confirmação.

## Voltas e visitas (agenda)

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /voltas | Voltas num intervalo `data_inicio`/`data_fim`, filtros opcionais `equipa_id`, `viatura_id`, `profissional_id`, `estado`. Sem `vista_geral`, mostra voltas das equipas atuais ou da escala histórica do profissional (RF49) | todos |
| GET | /voltas/visitas | Visitas num intervalo `data_inicio`/`data_fim`, filtros opcionais `utente_id`, `equipa_id`, `viatura_id`, `profissional_id`, `estado`; inclui `pode_registar_ocorrencias` e `pode_registar_horarios` por visita | todos |
| POST | /voltas/prever-horarios | Calcula a geometria rodoviária e os horários previstos por visita, usando `data`, `utente_ids` e `hora_partida` (por omissão, `09:30`). Devolve também a distância e os minutos de deslocação entre paragens. Os horários (`inicio`, `fim`, `regresso_previsto`) são horas locais de Lisboa (`HH:MM:SS`), no mesmo formato que o `POST /voltas` recebe. Devolve também `duracao_visita_min`/`duracao_visita_max`, os limites que o `POST /voltas` aplica aos horários editados Sem rota por estrada (ORS indisponível ou local sem coordenadas) não falha: devolve os horários seguidos sem deslocação, com `distancia_km`, `geometria` e `tempos_viagem_min` a `null`. Recusa (400) uma lista vazia, `utente_ids` duplicados, utentes inexistentes ou sem local (a mensagem indica os ids) | utilizadores autenticados |
| POST | /voltas | Cria uma volta (data + equipa + viatura + lista de `utente_ids`), agrupando utentes do mesmo local. Aceita `hora_partida` e `horarios_visitas` editáveis; valida os intervalos de deslocação rodoviária e a duração de cada visita editada (entre `DURACAO_VISITA_MINIMA_MIN` e `DURACAO_VISITA_MAXIMA_MIN` do `parametro_sistema`; por omissão 10 e 180 min) antes de gravar visitas `PLANEADA`. Recusa (400) se o regresso ultrapassar a hora-limite de Beja. Recusa (400) uma lista vazia, `utente_ids` duplicados, utentes inexistentes ou sem local (a mensagem indica os ids), como o `prever-horarios` | coordenador |
| GET | /voltas/{id} | Detalhe completo: dados da volta + paragens aninhadas, cada uma com a sua lista de visitas (horários previstos/reais, estado, prioridade do utente) + `percurso` por estrada gravado no planeamento (Base → paragens → Base, `[lat, lng]`, ou `null`) + resumo calculado (durações, distância, avisos de coerência) e flags de permissão por volta/visita | utilizadores com âmbito de leitura |
| PUT | /voltas/{id}/confirmar | Confirma uma volta em RASCUNHO (grava `confirmada_por`/`confirmada_em`, exigidos pela BD para qualquer estado seguinte). Recusa (409) se a viatura/equipa já estiver confirmada noutra volta com horário sobreposto | coordenador |
| PUT | /voltas/{id}/concluir | Conclui uma volta confirmada/em curso apenas se todas as visitas estiverem concluídas ou canceladas; não cria horários reais nem participantes | coordenador com âmbito de leitura, profissional escalado |
| PUT | /voltas/{id}/reagendar | Muda `data`, `hora_partida`, `equipa_id` e `viatura_id` de uma volta que ainda não começou (RF19). As visitas deslocam-se todas o mesmo tempo. 409 com a volta em conflito; 400 depois da hora-limite de Beja | coordenador |
| PUT | /voltas/{id}/cancelar | Cancela a volta, com motivo obrigatório, e as visitas por fazer. 409 se já houver visitas feitas ou a decorrer | coordenador |
| PUT | /voltas/{id}/horarios-reais | Regista a saída e/ou o regresso reais da volta e audita o autor. Em dois passos (RF47), ver abaixo | profissional de saúde escalado |
| PUT | /voltas/{id}/visitas/{visita_id}/horarios-reais | Regista o início e/ou fim reais da visita (ou corrige os de uma visita concluída, enquanto a volta não estiver concluída), audita o autor e propaga atrasos para as visitas seguintes. O primeiro registo põe a volta em curso. Em dois passos (RF47), ver abaixo | profissional de saúde da execução |
| PUT | /voltas/{id}/visitas/{visita_id}/cancelar | Cancela uma visita planeada/em curso, com motivo obrigatório (RF29). Se ainda não tinha começado, refaz os horários das seguintes por começar, o regresso previsto e a rota sem essa paragem. Não permite cancelar uma visita já concluída ou cancelada | coordenador |
| POST | /voltas/{id}/visitas/{visita_id}/retirar | Retira uma visita por iniciar, que volta a pendente. As anteriores mantêm a hora e as seguintes são refeitas pela rota que sobra | coordenador |

Os dois `horarios-reais` nunca gravam ao primeiro pedido. Sem `confirmar`, devolvem
a proposta: `visitas_alteradas` (horário atual e novo), `regresso_previsto`, aviso da
hora-limite de Beja, `conflitos` (mesmo utente, viatura, equipa e profissionais) e
`token_previsao`. Para gravar, repete-se o pedido com `confirmar: true` e esse
`token_previsao`. Devolvem 409 se a agenda tiver mudado entretanto ou se houver conflitos.

Ainda não é possível acrescentar uma visita a uma volta já criada.

## Ocorrências

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /ocorrencias/tipos | Catálogo de tipos ativos, incluindo visibilidade padrão | autenticados |
| POST | /ocorrencias | Cria uma ocorrência de uma volta OU de uma visita (exatamente uma). Valida tipo, texto, visibilidade e minutos de atraso; o servidor atribui `autor_id` e a BD o instante (RNF04) | profissional de saúde da execução/escala |
| POST | /ocorrencias/{id}/corrigir | Corrige o texto (e os minutos de atraso) criando uma versão nova; a anterior nunca é alterada (RF45). 409 se já tiver sido corrigida | profissional de saúde da execução/escala |
| GET | /ocorrencias | Lista ocorrências em vigor, cada uma com `versoes_anteriores`. Filtros opcionais `volta_id`, `visita_id`; `incluir_visitas=true` junta às da volta as das suas visitas; aplica âmbito de leitura e exclui notas clínicas para administradores | utilizadores autorizados |

A autorização de escrita usa `profissional.utilizador_id`, `profissional.ativo`,
`visita_participante` (quando existem participantes) ou `volta_profissional`
(escala registada para a volta antes da execução). Não usa a equipa atual como
prova de participação. Ocorrências podem ser acrescentadas após a conclusão;
horários ficam bloqueados em visitas concluídas/canceladas e voltas fechadas.
O feedback de 02/12/2026 e os testes locais estão documentados em
[`validacao-visitas.md`](validacao-visitas.md).

## Rotas (preparação para o algoritmo)

Ainda não implementado. Nesta fase não há cálculo de rotas nem endpoint de
exportação de dados para o algoritmo — é uma fase futura. O frontend já tem
um botão placeholder "Gerar Rota Ótima" (`BarraAcoesDashboard.tsx`).

## Relatórios

| Método | Rota | Descrição | Perfis |
|---|---|---|---|
| GET | /relatorios/resumo | Resumo agregado com total de utentes não inativos, visitas não canceladas de hoje e utentes ativos urgentes com visitas pendentes/planeadas; série de visitas não canceladas por `data_inicio`, `data_fim` e `agrupamento` (`dia`, `semana`, `mes`); distribuição dos utentes não inativos por prioridade atual. As contagens de visitas respeitam o âmbito de leitura do utilizador | utilizadores autenticados |

## Utilizadores

Ainda não implementado (gestão de contas/perfis por um admin).

## Sistema

| Método | Rota | Descrição | Estado |
|---|---|---|---|
| GET | /health | Estado da API e do PostGIS | implementado |

## Em aberto

- Autorização por perfil nos endpoints (hoje qualquer utilizador autenticado acede a tudo).
- Paginação em `GET /utentes` e `GET /voltas`.
- Acrescentar uma visita a uma volta já criada.
- Geocodificação automática a partir da morada ao criar um local (hoje as coordenadas são só marcadas manualmente no mapa).
- Rotas (algoritmo) e gestão de utilizadores: por implementar.
- Mensagens e notificações (menu "Mensagens"): fazem parte desta fase?
