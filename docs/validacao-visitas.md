# Visitas — registo de ocorrências e horários reais

Feedback da Prof. Teresa Godinho (02/12/2026): permitir acrescentar ocorrências na vista Visitas; reservar o registo destas e das horas reais aos profissionais da equipa que realizou a visita, não ao coordenador.

## Análise e decisões

- O versão original tinha a página `VisitasPage.tsx` como placeholder. O detalhe da volta mostrava as ocorrências existentes, mas não oferecia criação. Os endpoints de ocorrências e horários reais aceitavam qualquer utilizador autenticado.
- `profissional.utilizador_id` associa o utilizador JWT ao profissional ativo. `visita_participante` identifica os participantes efetivos; quando ainda não existem, usa-se `volta_profissional`, a escala histórica da volta (a equipa executante deve corresponder à volta). Membros atuais não escalados não ganham permissão de escrita. A composição histórica não é substituída pela composição atual da equipa.
- `PROFISSIONAL_SAUDE` é o único perfil que escreve ocorrências e horários reais. Nem `COORDENADOR`, mesmo com vista geral ou ligado a um profissional, nem `ADMINISTRADOR` podem fazê-lo. A vista geral é uma permissão de consulta.
- Nas visitas planeadas de voltas confirmadas, ou em execução, a escala autoriza o registo. Uma ocorrência pode também ser registada numa visita concluída pelos participantes efetivos. Rascunhos, visitas canceladas e horários de visitas/voltas fechadas não permitem registo. Por omissão, quando não existem participantes individualizados, o registo do fim da visita confirma a tripulação escalada como equipa executante (comportamento existente do projeto); participantes explícitos são preservados. Não foi implementado um novo seletor de participantes.
- Para evitar uma via indireta, «Marcar como feita» deixa de concluir automaticamente visitas com horários previstos. A conclusão da volta exige que as visitas estejam concluídas ou canceladas; o coordenador com acesso pode fechar administrativamente, sem escrever horários reais. A partida/regresso da volta continuam opcionais no modelo e devem ser registados antes de fechar, se aplicáveis.
- A API devolve flags por visita/volta e valida novamente os pedidos de escrita. O formulário permite tipos ativos do catálogo, descrição, visibilidade padrão e minutos quando o tipo é atraso. O autor e o instante vêm do servidor/BD. Não se alteram ocorrências já registadas. A propagação automática de atrasos continua ligada ao registo das horas reais, não à criação isolada de uma ocorrência.
- O registo de horas reais grava autor e valores antes/depois na tabela `auditoria` já existente, na mesma transação. Não há migração nova: preservadas as dez migrações originais, o seed, as credenciais existentes, os dados históricos e a independência das viaturas.
- A autorização de outros módulos, a edição/retificação de ocorrências e a gestão de contas no frontend não fazem parte desta alteração. A vista Visitas lista visitas com volta associada; pendentes sem volta não aparecem, pois não têm execução atribuída.

## Preparar ambiente de desenvolvimento (PowerShell, raiz do projeto)

Se `.env` não existe: `Copy-Item .env.example .env` e configura as variáveis locais. Não versionar `.env`.

```powershell
docker compose up -d --build
docker compose logs --tail=80 db-migrate
docker compose run --rm db-migrate status
```

Devem existir 10 migrações aplicadas. Se o volume já tem erro de checksum, não alteres as migrações nem o histórico para o contornar. Usa uma instalação isolada, sem apagar o volume anterior (por exemplo `docker compose -p ulsba-visitas-qa up -d --build`, com os restantes contentores parados e repetindo `-p ulsba-visitas-qa` nos comandos seguintes). 

Só numa BD fictícia sem o seed, carrega os dados RF40 existentes:

```powershell
$cid = docker compose ps -q db
$dbUser = (docker compose exec -T db printenv POSTGRES_USER).Trim()
$dbName = (docker compose exec -T db printenv POSTGRES_DB).Trim()
docker cp ".\db\seed\0001_dados_ficticios.sql" "${cid}:/tmp/rf40_seed.sql"
docker compose exec -T db psql -X -U $dbUser -d $dbName -v ON_ERROR_STOP=1 -f /tmp/rf40_seed.sql
```

O seed original não associa contas aos profissionais. Para testar, o script seguinte cria quatro contas opcionais de desenvolvimento e liga os profissionais fictícios existentes. Não altera contas preexistentes ou palavras-passe já definidas; aborta se houver conflitos. Mostra as palavras-passe aleatórias geradas **apenas na primeira execução**. Guarda-as localmente e não as partilhes nem faças commit.

```powershell
docker compose exec -T backend python scripts/criar_contas_teste_visitas.py --sandbox
```

| Email | Perfil / profissional |
|---|---|
| `visitas.coordenador@exemplo.invalid` | Coordenador com vista geral |
| `visitas.equipa-a@exemplo.invalid` | Enf. Ana Silva, equipa A, escalada nas voltas RF40 A |
| `visitas.equipa-b@exemplo.invalid` | Enf. Marta Lopes, equipa B, escalada nas voltas RF40 B |
| `visitas.equipa-a-nao-escalado@exemplo.invalid` | Enf. Rui Pacheco, equipa A, não escalado nas voltas RF40 existentes |

Aceder a `http://localhost:5173/visitas`. O RF40 tem visitas de novembro de 2026: definir De = 01/11/2026, Até = 30/11/2026 para ver os exemplos. RF40-V13 (12/11/2026, equipa A) e RF40-V14 (13/11/2026, equipa B) são voltas confirmadas do seed. Se já executaste/alteraste estes dados, usa outra visita planeada fictícia.

## Testes de aceitação na plataforma

| Teste | Ação | Resultado esperado |
|---|---|---|
| Q1 | Entrar como coordenador e abrir Visitas | Lista e detalhe disponíveis no âmbito autorizado; não há botão para adicionar ocorrências nem formulário de horas reais |
| Q2 | Entrar como Ana (A), abrir visita planeada da RF40-V13 | Formulários de horários e ocorrências disponíveis |
| Q3 | Registar entrada real (sem fim) | Estado Em execução; início persistido |
| Q4 | Tentar saída anterior ou igual à entrada | Erro; horários inválidos não gravados |
| Q5 | Registar uma saída posterior à entrada | Estado Concluída, duração real calculada, histórico mantido |
| Q6 | Acrescentar uma Nota clínica numa visita concluída | Ocorrência gravada com autor, data/hora e visibilidade; horários fechados sem edição |
| Q7 | Acrescentar uma ocorrência de atraso durante uma visita | Exige minutos inteiros positivos e descrição; registo associado à visita correta |
| Q8 | Voltar ao detalhe da volta na Agenda | Mesmas ocorrências/horas reais; campos disponíveis apenas se autorizados |
| Q9 | Entrar como Marta (B) | Visitas A não aparecem no âmbito normal; pedidos diretos de escrita sobre visita A devolvem 403 |
| Q10 | Entrar como Rui (A, não escalado na RF40-V13) | Pode consultar as visitas da equipa atual, mas não efetuar registos nas visitas da escala em que não participa |
| Q11 | Como coordenador, tentar «Marcar como feita» com visitas ainda por executar | Recusa (409) e nenhum horário real é fabricado |
| Q12 | Como profissional escalado, registar saída/regresso no detalhe da volta | Aceite enquanto a volta estiver confirmada/em curso; coordenador não pode fazê-lo |
| Q13 | Abrir de novo numa nova sessão autenticada | Dados persistidos no backend e consultáveis conforme as permissões |

## Testes automáticos

```powershell
docker compose exec -T backend pytest -q
cd frontend
npm ci
npm run lint
npm run test
npm run build
npx playwright install chromium
npm run test:e2e -- visitas.spec.ts
```

