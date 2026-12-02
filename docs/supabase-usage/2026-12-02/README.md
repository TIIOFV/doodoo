# Revisão local do consumo — 02/12/2026

As melhorias continuam **locais, sem commit novo, push, publicação, SQL remoto,
migração ou alteração no Supabase de produção**. A branch foi preservada:
`release/doo-doo-fixes-2026-12-01`, HEAD `8eadd0a`. As alterações e os artefatos
que já existiam no workspace foram mantidos. Os testes desta revisão escrevem
neste diretório, sem substituir os relatórios anteriores.

## Evidência e versão servida

O painel informado pelo usuário mostrou **1,361 GB de ingestão para 1 GB de
franquia**. Foram consultados, sem alteração, os dois arquivos do Iris:

- `C:/Projetos/iofv-gestao/docs/releases/supabase-api-routes-2026-12-02.json`.
- `C:/Projetos/iofv-gestao/docs/releases/limpeza-e-prontidao-2026-12-02.md`.

A consulta limitada aos 50 maiores grupos retornou 654 chamadas: 473 com origem
Doo Doo, 57 Iris e 124 sem origem. No Doo Doo, mensagens tiveram 153 GET e 71
OPTIONS; perfis, 80 PATCH, 5 GET e 5 OPTIONS; canais, 68 GET e 3 OPTIONS.
Os eventos retornados vão de 13:04:25 a 14:02:25 UTC, aproximadamente 58 minutos.
Não sabemos quantas sessões, dispositivos ou abas estavam ativos. O recorte pode
omitir outros grupos e não mede os bytes de logs por chamada. **Não comprova
loop, duplicação em produção ou participação nos GB do ciclo mensal.**

A verificação por leitura separou três estados:

| Estado | Evidência |
| --- | --- |
| Fonte local inicial | HEAD `8eadd0aceb0af3fffb365e18cc3878dd31f2c22f`, com as correções anteriores; melhorias desta revisão ainda sem commit |
| Integração anterior | [PR #1](https://github.com/TIIOFV/doodoo/pull/1) integrado em `main` em 01/12, squash `c5e1d18373495fac54421656cc9d11df4d3c873a`; status Vercel success observado em 02/12 |
| Publicação anterior confirmada | [Endpoint público /api/release](https://appdoodoo.vercel.app/api/release) respondeu HTTP 200, commit `c5e1d18373495fac54421656cc9d11df4d3c873a`, branch `main`, ambiente `production` |

Os bundles públicos de `/dashboard` também contêm as assinaturas da recuperação
com 60/120 segundos, verificação de hints já recebidos e presença com heartbeat
de 60 segundos. A fonte de `chatMessageRecovery.ts` lida em `main` tinha blob
`281071710a600429b879af93a9b7fcccfc388cba`, igual à versão local inicial.
Detalhes: [github-version.json](github-version.json) e
[public-version.json](public-version.json). Isso confirma a publicação anterior;
não homologa autenticação, RLS, entrega ou consumo real. Nenhum deploy foi feito
nesta revisão.

## Diagnóstico e implementação

### Canais, resumos e não lidas

Layout e página consultavam canais independentemente. Em três idas e voltas ao
chat, o cenário controlado fez sete GET de canais. `chatReadCache.ts` agora
compartilha a mesma leitura e a mesma requisição em andamento dentro da aba,
por cliente e usuário autenticado. O TTL permanece em 180 segundos. A página
também reutiliza seu resumo recente durante a navegação.

O cache fica apenas em memória, devolve cópias dos dados e é invalidado por
mudanças de canais/mensagens, mutações locais e atualização de acesso. Troca de
sessão e revalidação de permissões descartam os escopos e respostas pendentes.
Uma invalidação durante a consulta impede que ela repovoe o cache com uma
resposta anterior à mudança. As retentativas desse conflito são limitadas a
três, para evitar uma sequência sem fim sob alterações contínuas. Combinações
antigas de consultas são descartadas quando há 32 entradas sem necessidade de
manter todas em memória.

A consulta de não lidas dos últimos sete dias não paginava. A página também
dependia de uma leitura recente sem paginação explícita. Agora há páginas de
200 mensagens, cursor composto por `created_at` e `id` e lotes de até 100 canais.
O filtro de remetente, exclusão lógica e `metadata.lidoPor` por nome foi mantido.
O diretório usa páginas explícitas de 200 canais.

A barra lateral continua pedindo somente os campos necessários ao contador.
Ela não baixa texto e anexos apenas para compartilhar a projeção completa da
página. Os canais são compartilhados entre layout/página; as duas projeções de
mensagens têm caches separados. A leitura fresca de associação à conversa
aberta no retorno de foco continua independente do cache, agrupada por dois
segundos, para detectar revogação quando o evento removido deixa de ser visível.

Páginas adicionais **podem aumentar as chamadas em históricos grandes**, pois
agora a resposta é completa. Redução de chamadas não é o único critério: o
contador não deve ficar silenciosamente truncado no limite da API. Não foi
consultada a configuração real de limite de linhas; a validação local usa as
páginas solicitadas de 200 linhas.

### Recuperação, Realtime e assinaturas

A recuperação HTTP continua independente da chegada de Realtime e Broadcast.
O cursor avança somente com a varredura HTTP concluída, preservando a pequena
sobreposição e a deduplicação por ID. Realtime não avança esse cursor, evitando
pular mensagens anteriores que ficaram sem evento.

A paginação de recuperação passou de offsets para cursor composto. Um teste
com 450 mensagens no mesmo instante remove 100 registros já visitados entre
páginas e comprova a recuperação de todas as mensagens que ainda precisam ser
percorridas. Offsets poderiam deslocar a próxima página nesse cenário.

Hints simultâneos do mesmo ID continuam agrupados. Hints conhecidos ou offline
não fazem GET; após a resposta, uma nova verificação de deduplicação cobre a
chegada concorrente por Realtime. O conteúdo recebido por Broadcast não é
usado como mensagem: o ID é consultado com a sessão do destinatário e RLS.

Foi reproduzida uma reconexão durante uma consulta em andamento: a solicitação
de nova varredura era descartada e a mensagem posterior aguardava o ciclo
seguinte. Agora uma reconexão desse tipo agenda **uma** varredura após a atual,
respeitando o agrupamento de dois segundos e o backoff de falhas. O primeiro
SUBSCRIBED da sessão não provoca essa repetição.

Na página, o primeiro SUBSCRIBED também deixa de recarregar o histórico já
solicitado pela seleção da conversa. Reconexões seguintes continuam recarregando
a conversa ativa. Alterações de avatar/preferências não recriam o diretório,
a recuperação ou as assinaturas. Os handlers consultam as preferências atuais;
um teste altera confirmação de leitura com a conversa aberta e confere que a
nova mensagem respeita a configuração, sem recriar tópicos ou ler canais.
Uma preferência alterada enquanto o histórico está em andamento também é
reavaliada ao receber a resposta e entre os lotes de confirmação de leitura.

### Presença entre abas

A auditoria encontrou um escritor no hook do portal por aba, além dos caminhos
explícitos de saída. A página de chat usa o contexto de presença. O problema
comprovado era a multiplicação do heartbeat entre abas do mesmo usuário.

Web Locks agora mantém uma aba responsável pela gravação por usuário/origem.
As demais continuam publicando suas concessões locais de atividade e enviando
mudanças manuais/retentativas à responsável. A preferência manual e o estado de
confirmação/erro se propagam pelo storage. A responsável cede a uma aba visível
quando há outra ativa; ao fechar ou sair da página, libera a responsabilidade.
O navegador também libera locks quando a aba termina.

Durante a validação, um lock curto por PATCH ainda permitiu duplicatas: o
renderer seguinte podia adquirir o lock antes de receber a confirmação via
storage. A implementação final mantém a responsabilidade entre as gravações.
O teste de três abas foi repetido no build otimizado, incluindo transferência
para uma aba visível, fechamento da responsável, offline manual e retentativa
iniciada em outra aba após falha.

Heartbeat de 60 segundos, ausência por inatividade de 180 segundos, tolerância
de 30 segundos ao ocultar a janela e expiração de 180 segundos **não foram
aumentados**. Offline manual não continua atualizando `last_seen`. Falha sem
confirmação não vira sucesso. Sem Web Locks ou storage utilizável, o mecanismo
independente continua funcionando; nessa condição, não se garante uma única
gravação entre abas. Dispositivos, perfis de navegador e origens diferentes
também continuam independentes.

## Medições comparáveis

[routes-before.json](routes-before.json) e [routes-after.json](routes-after.json)
foram produzidos pelo mesmo `scripts/supabase-route-measurements.mjs`, em Next
dev, com Chrome, serviços simulados e relógio virtual compartilhado pelo contexto.
Contagens incluem a carga inicial e contam requisições, não linhas nem bytes.
Nos cenários de cinco minutos, atividade é enviada a cada minuto para não
misturar a redução com ausência por inatividade. Três abas compartilham a mesma
sessão do mesmo usuário no mesmo contexto de navegador.

| Cenário | GET canais antes → depois | GET mensagens antes → depois | PATCH perfis antes → depois |
| --- | ---: | ---: | ---: |
| Uma aba, cinco minutos | 2 → 2 | 9 → 9 | 6 → 6 |
| Três abas, cinco minutos | 6 → 6 | 27 → 27 | **18 → 6** |
| Três idas/voltas ao chat | **7 → 1** | **12 → 7** | 1 → 1 |
| Três retornos de foco com visibilitychange | 1 → 1 | 6 → 6 | 1 → 1 |
| Três retornos online após offline simulado | 1 → 1 | 6 → 6 | 2 → 2 |

O último cenário testa os eventos de conectividade do navegador. Separadamente,
o teste de entrega fecha o WebSocket da fixture e comprova reconexão e recuperação
sem eventos de mensagens nem Broadcast. Para a corrida durante HTTP, a mesma
fixture executou a fonte original de HEAD e a fonte local:

| Instante após reconectar durante HTTP | Fonte original | Fonte local |
| --- | --- | --- |
| Dois segundos | 3 GET de mensagens no total, mensagem posterior ainda ausente | 4 GET no total, mensagem recuperada |
| Sessenta segundos | 4 GET no total, mensagem recuperada | 4 GET no total, mensagem recuperada |

Fontes: [reconnect-before/local-tests.json](reconnect-before/local-tests.json) e
[recovery/local-tests.json](recovery/local-tests.json). A mudança antecipa a
recuperação nesse cenário; não reduz o total da janela de um minuto.

O harness intercepta as APIs e não mede preflight OPTIONS real. Relógio virtual,
agendamento do navegador e timing das respostas não reproduzem a frota real.
As outras rotas permanecem nos JSON; houve variação de uma consulta de tarefas
no cenário de retorno online, sem alteração nesse módulo, por timing da fixture.
Nenhuma dessas contagens foi convertida em promessa de economia de GB.

## Arquitetura atual, Supabase Presence e Redis

| Alternativa | Ganho observado/possível | Custo e decisão |
| --- | --- | --- |
| Cache e coordenação atuais | Ganho local medido: 18 → 6 PATCH em três abas; 7 → 1 GET de canais e 12 → 7 de mensagens na navegação | Implementado; preserva contratos do banco e consumidores atuais |
| Supabase Presence | Pode representar conexões efêmeras e reduzir gravações frequentes de presença no Postgres | Exigiria adaptar leitores e autorização de canais, conservar preferência manual e último acesso durável e medir tráfego/fanout Realtime; não implementado |
| Redis | Poderia compartilhar cache/coordenação entre processos ou dispositivos | Exigiria serviço intermediário autenticado, invalidação em todos os escritores (inclusive Iris), chaves por usuário/permissão, TTL, observabilidade e operação adicional; não há ganho incremental medido que o justifique |

Segundo a [documentação de Presence](https://supabase.com/docs/guides/realtime/presence),
cada cliente publica estado e o servidor reconcilia os participantes. Isso não
substitui a persistência de preferência e último acesso exigida aqui. A própria
documentação recomenda mudanças pouco frequentes. Há
[limites de conexões e mensagens Presence](https://supabase.com/docs/guides/realtime/limits)
e [autorização de canais](https://supabase.com/docs/guides/realtime/authorization)
que precisariam ser testados no projeto compartilhado.

O padrão [cache-aside do Redis](https://redis.io/docs/latest/develop/use-cases/cache-aside/)
usa leitura de cache, fallback ao banco e invalidação/TTL. Aplicá-lo a respostas
autorizadas do Supabase seria uma mudança de arquitetura e não dispensa RLS nem
a atualização das permissões. A decisão é **manter a arquitetura atual**.
Reavaliar infraestrutura somente após medir tráfego representativo, taxa de
acerto, latência, falhas e bytes por serviço. Nenhuma migração é necessária para
esta candidata; nenhum Redis ou canal Presence novo foi criado.

## Validação e limites

Resultados consolidados em [validation.json](validation.json), com os logs dos
comandos ao lado. Os quatro scripts solicitados foram executados, com casos
adicionais para concorrência, paginação, invalidação, privacidade e falhas.
Resultado final: **51 testes simulados aprovados** (11 de recuperação, 8 de
entrega, 14 de presença/visão geral, 12 de navegação e 6 de cache). Lint sem
erros e com 17 avisos de imagens existentes; typecheck e ambos os builds
aprovados. A comparação completa por rota está em
[routes-comparison.json](routes-comparison.json).
O cache tem uma suíte local própria. Lint, typecheck e builds isolados normal e
legacy usam a configuração do projeto; os builds usam host fictício e chave
simulada através de `scripts/phase-3-local.mjs`, sem credenciais de produção.

Os testes de navegador sobre o build otimizado verificam entrega, centro de
notificações/popups simulados, não lidas, presença, digitação, navegação,
revogação de associação, reconexão e recuperação. Os testes de cache verificam
isolamento de usuários/clientes, descarte após logout, falha sem cache válido,
mudança durante consulta e 1.230 mensagens com timestamps iguais. São **testes
simulados**, não integração com Supabase real, Safari físico ou push real.

RLS e contratos de escrita continuam nos mesmos caminhos autenticados. As
políticas, limites do projeto, Realtime real, comportamento sob suspensão do
sistema e consumo real não foram homologados. Os dois aplicativos compartilham
backend: nenhum ajuste do Iris foi alterado por este trabalho.

Após eventual publicação autorizada, a medição útil é uma janela representativa
com sessões/abas identificadas de forma anônima, contagens por rota/método/status,
separação de OPTIONS e bytes por serviço, comparando também as taxas de novos
logs. O acumulado mensal não diminui com esta otimização. A amostra atual não
permite atribuir os GB ao Doo Doo.

Foi feita a revisão de feedback Next.js exigida por AGENTS.md. Não restou um
problema verificado do framework que qualificasse um relato; as falhas
reproduzidas e corrigidas eram da coordenação da aplicação e de fixtures.
