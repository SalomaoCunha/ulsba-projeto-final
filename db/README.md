# Base de dados — PostgreSQL 16 + PostGIS 3.4

> **Projeto ULSBA — apenas dados fictícios.**
>
> Todos os comandos devem ser executados no **PowerShell, na raiz do repositório**, onde se encontra o ficheiro `docker-compose.yml`, com o Docker Desktop iniciado.

## 1. Estrutura

| Caminho | Descrição |
|---|---|
| `init/01-postgis.sql` | Ativa a extensão PostGIS na primeira inicialização de um volume PostgreSQL vazio. |
| `migrations/0001_modelo_inicial.sql` | Modelo relacional inicial: 30 tabelas, 18 ENUM, relações, índices, triggers e vistas. |
| `migrations/0002_extensoes_modelo_documentado.sql` | Adiciona `escala_profissional`, `territorio_cobertura` e o snapshot geográfico de `paragem`. |
| `migrations/0003_integridade_operacional.sql` | Reforça as regras de integridade de voltas, visitas, recursos, participantes e retificações (triggers adiados até ao commit). |
| `migrations/0004_ajuste_niveis_urgencia.sql` | Desativa os níveis provisórios A/B/C/NU e introduz U0, U1, U2, NU1 e NU2. |
| `migrations/0005_expor_situacao_clinica_notas.sql` | Corrige `vw_utente_ficha`, que nunca expunha `situacao_clinica`/`notas` (o `PUT /utentes/{id}` apagava-os sem querer). |
| `migrations/0006_viatura_bloqueio.sql` | Nova tabela `viatura_bloqueio`: impedimentos/manutenção de uma viatura por intervalo de dias. |
| `migrations/0007_remover_zonas_ficticias_das_equipas.sql` | Remove designações territoriais fictícias das equipas de demonstração. |
| `migrations/0008_backfill_volta_profissional.sql` | Preenche `volta_profissional` em voltas antigas que nunca tiveram tripulação registada (impedia-as de serem confirmadas). |
| `migrations/0009_recalcular_horarios_visitas_antigas.sql` | Recalcula horários sequenciais de visitas em voltas antigas que tinham todas o mesmo horário "congelado". |
| `migrations/0010_remover_viatura_habitual_equipa.sql` | Elimina `equipa.viatura_habitual_id`; a viatura passa a ser selecionada por volta, sem afetação fixa. |
| `migrations/0011_tempo_deslocacao_estimado.sql` | Acrescenta `volta.tempo_deslocacao_estimado_min` (deslocações por estrada). |
| `migrations/0012_percurso_estimado_volta.sql` | Acrescenta `volta.percurso_estimado`, o percurso por estrada desenhado no mapa. |
| `migrations/0013_rotas_por_estrada_sem_falhas.sql` | Deixa gravar a rota por estrada em voltas antigas, apaga estimativas em linha reta e impede que voltem a existir. |
| `migrations/0014_base_hospital_beja.sql` | Põe a base no Hospital José Joaquim Fernandes e apaga as rotas que partiam do ponto antigo, para serem recalculadas. |
| `migrations/0015_auditoria_consultas.sql` | Acrescenta `CONSULTA` às operações de `auditoria`, para registar quem abre a ficha de um utente. |
| `migrations/0016_limpar_voltas_de_teste.sql` | Apaga as voltas de demonstração com horários impossíveis, por fechar ou de teste (identificadas por id e data). |
| `migrate/Dockerfile` e `migrate/runner.py` | Serviço Docker `db-migrate` que aplica apenas as migrações pendentes e mantém o histórico de versões. |
| `migrate/test_runner.py` | Testes do mecanismo de migrações. |
| `tests/0001_verificacao_postgis.sql` | Verificação SQL do modelo e do PostGIS; reverte os dados temporários com `ROLLBACK`. |
| `tests/0002_verificacao_seed_rf40.sql` | Verificação SQL dos dados fictícios semeados (RF40); reverte os dados temporários com `ROLLBACK`. |


**Após as catorze migrações:** 33 tabelas de domínio (as 32 originais + `viatura_bloqueio`), 18 ENUM e cinco níveis de urgência ativos. O migrador acrescenta a tabela técnica `public.schema_migrations`, que não pertence às tabelas de domínio.

A documentação do modelo e dos requisitos encontra-se em [`docs/modelo-dados.md`](../docs/modelo-dados.md) e [`docs/requisitos.md`](../docs/requisitos.md).

## 2. Primeira instalação — base de dados nova

Se ainda não existir um ficheiro `.env` na raiz, cria-o a partir do exemplo:

```powershell
Copy-Item .env.example .env
notepad .env
```

Configura `POSTGRES_USER`, `POSTGRES_PASSWORD` e `POSTGRES_DB`.

Inicia os serviços:

```powershell
docker compose up -d --build
```

O Docker segue esta sequência:

1. Inicia `db` (PostgreSQL/PostGIS) e aguarda que esteja disponível.
2. Executa `db-migrate`, aplicando `0001` → ... → `0016`, ou apenas as versões pendentes.
3. Inicia o backend FastAPI após a conclusão bem-sucedida das migrações.
4. Inicia o frontend.

**Numa base nova não é necessário executar SQL manualmente nem utilizar `baseline`.** É normal que o contentor `db-migrate` termine com o estado `Exited (0)`; trata-se de um serviço de execução única.

## 3. Confirmar que as migrações foram aplicadas

```powershell
# Estado dos contentores
docker compose ps -a

# Logs das migrações
docker compose logs --tail=100 db-migrate

# Versões aplicadas e pendentes
docker compose run --rm db-migrate status
```

No DBeaver, consulta o histórico:

```sql
SELECT version, filename, origem, aplicada_em
FROM public.schema_migrations
ORDER BY version;
```

Numa instalação nova, devem existir as versões 1 a 16 com `origem = 'migrate'`. Para verificar os níveis de urgência:

```sql
SELECT codigo, designacao, ordem, ativo
FROM public.nivel_urgencia
ORDER BY ativo DESC, ordem;
```

Devem estar **ativos** U0, U1, U2, NU1 e NU2; os códigos antigos A, B, C e NU permanecem **inativos** para preservar o histórico.

## 4. Comandos do dia a dia

```powershell
# Iniciar/reconstruir o projeto
docker compose up -d --build

# Parar os serviços sem eliminar os dados
docker compose down

# Verificar as migrações
docker compose run --rm db-migrate status

# Aplicar explicitamente apenas as migrações pendentes
docker compose run --rm db-migrate migrate

# Ver erros do migrador
docker compose logs --tail=100 db-migrate
```

Ao acrescentar uma migração, o serviço deve aplicar **apenas essa nova versão**. O migrador regista versão, nome do ficheiro, data, origem e checksum SHA-256 na tabela `schema_migrations`.

**Não alteres ficheiros de migração já aplicados.** O migrador verifica os checksums e recusa discrepâncias. Para mudar o esquema, cria uma nova migração incremental.

> O serviço é executado pelo Docker Compose durante a criação/recriação de `db-migrate`, não por um simples `docker restart` isolado. Se quiseres garantir a verificação de migrações pendentes em qualquer momento, utiliza `docker compose run --rm db-migrate migrate`.

## 5. Base de dados existente — migrações anteriormente executadas à mão

**Esta secção não se aplica a instalações novas.** Se o volume já contém o esquema criado manualmente, é necessário registar uma *baseline* uma única vez, para impedir que o migrador tente recriar as mesmas tabelas.

Primeiro, inicia apenas a BD e constrói o migrador:

```powershell
docker compose up -d db
docker compose build db-migrate
```

Faz uma cópia de segurança:

```powershell
docker compose exec db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/ulsba_pre_baseline.dump'
docker compose cp db:/tmp/ulsba_pre_baseline.dump ./ulsba_pre_baseline.dump
```

Guarda o backup fora do Git. Depois, verifica o estado:

```powershell
docker compose run --rm db-migrate status
```

**Apenas se confirmares que as quatro migrações foram realmente aplicadas e que o esquema está na versão 4**, regista a baseline 4. A migração 0005 será então aplicada pelo migrador:

```powershell
docker compose run --rm db-migrate baseline 4
docker compose up -d --build
```

A `baseline` regista as migrações existentes sem executar de novo o SQL nem eliminar dados. Se o comando `status` indicar uma versão incompleta ou inconsistente, **não executes `baseline 4`**: verifica primeiro o esquema e as migrações em falta.

## 6. Executar o teste SQL da base de dados

Após as migrações, executa:

```powershell
docker compose exec -T db sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -f /db-tests/0001_verificacao_postgis.sql'
```

O teste verifica, entre outros aspetos, as 32 tabelas de domínio da proposta inicial (lista fixa, anterior à migração 0006), os 252 atributos, os 18 ENUM, o SRID 4326 e algumas restrições geográficas e operacionais. Os dados criados durante a verificação são revertidos por `ROLLBACK`. **Em aberto:** o teste ainda não cobre a tabela `viatura_bloqueio` (migração 0006) nem as correções das migrações 0007-0009.

Este teste **não substitui** testes completos de regras de negócio, concorrência, autenticação ou auditoria da API.

## Migração 0010 — Independência das viaturas face às equipas

A migração `0010_remover_viatura_habitual_equipa.sql` remove somente
`equipa.viatura_habitual_id`. Não modifica os scripts históricos `0001`–`0009`
nem elimina viaturas/voltas/visitas. A relação operacional permanece
`volta.viatura_id`, definida ao planear a volta e independente da equipa.
Todas as visitas dessa volta utilizam a viatura selecionada por intermédio
`visita.paragem_id -> paragem.volta_id -> volta.viatura_id`.

Uma base de dados que já tenha as migrações antigas deve aplicar normalmente
`0010` através de `docker compose up -d --build`, com o seu histórico de
checksums intacto. Não executar `docker compose down -v` para forçar a migração.
O seed RF40 foi atualizado para ser executado **após** `0010` numa base de
desenvolvimento; não corre automaticamente.

## Migração 0013 — Rotas por estrada em todas as voltas

O SQL não consegue chamar o OpenRouteService, por isso a migração prepara os
dados e o backend preenche-os:

1. Aplicar a `0013` (`docker compose run --rm db-migrate migrate`).
2. Arrancar o backend com `ORS_API_KEY`: as voltas sem rota são preenchidas em
   segundo plano. Só grava distância, tempo de deslocação e percurso.
3. Opcional, para as voltas por concluir cujo horário não contava com as
   deslocações: `python scripts/recalcular_deslocacoes.py --dry-run` e, se
   estiver certo, sem `--dry-run`. Este passo muda horas de visitas.

Confirmar que não falta nenhuma (deve devolver 0 linhas):

```sql
SELECT id, data, estado FROM volta v
WHERE percurso_estimado IS NULL AND EXISTS (SELECT 1 FROM paragem p WHERE p.volta_id = v.id);
```
