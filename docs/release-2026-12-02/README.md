# Publicação dos ajustes de consumo — 02/12/2026

Preparação autorizada pelo usuário após a revisão local. Branch:
`release/supabase-usage-2026-12-02`, baseada em
`c5e1d18373495fac54421656cc9d11df4d3c873a` de `main`.

## Alteração

O portal compartilha leituras de canais entre layout e chat, reutiliza resumos
por usuário e agrupa requisições simultâneas. Mensagens recentes e contadores
agora paginam explicitamente. A recuperação usa cursor composto e atende uma
reconexão ocorrida durante uma consulta, preservando rajadas acima de 200.

A presença mantém uma aba responsável por usuário/origem, com transferência
para uma aba visível, retomada após fechamento, status manual, último acesso e
feedback de falha/retentativa. Navegadores sem coordenação disponível preservam
o funcionamento independente. Preferências de leitura são reavaliadas durante
carregamentos; alterações de preferência não recriam as assinaturas.

Medições simuladas comparáveis: três abas por cinco minutos passaram de 18 para
6 PATCH de presença. Três idas e voltas ao chat passaram de 7 para 1 GET de
canais e de 12 para 7 GET de mensagens. Isso não estima economia mensal de GB.

## Validação

- Os hashes do código da aplicação coincidem com a candidata dos 51 testes
  simulados: 11 de recuperação, 8 de entrega, 14 de presença/visão geral,
  12 de navegação e 6 de cache.
- Lint sem erros, 17 avisos de imagens existentes; typecheck e builds isolados
  normal e legacy aprovados. Build de publicação conferido antes do envio.
- [Diagnóstico e medições](../supabase-usage/2026-12-02/README.md) e
  [resultados completos](../supabase-usage/2026-12-02/validation.json).
- Fluxos autenticados usam APIs/WebSockets simulados. A verificação pública de
  deploy não equivale à homologação real de RLS, presença e entrega.

Esta publicação não executa SQL, migração, limpeza de Storage ou configuração
do banco compartilhado com Iris. Não introduz infraestrutura. O commit usa uma
lista explícita de arquivos, preservando os outros trabalhos do workspace.

## Verificação da publicação

Conferir os checks da candidata, integrar o PR e verificar o commit servido
pelo endpoint público `/api/release`, além do carregamento público do portal.
O registro de conclusão fica em `deployment.json` neste diretório quando a
publicação for confirmada. A autorização não inclui executar migrações ou
alterar configurações do Supabase de produção.

## Medição posterior

Recarregar as abas para usar os bundles publicados. Comparar chamadas de
mensagens, canais e presença em janelas equivalentes com sessões/abas
conhecidas; contar OPTIONS separadamente. Observar novos logs por dia durante
24–48 horas e a tendência dos dias seguintes, separando Doo Doo e Iris.
Não foi obtida uma medição administrativa nova de ingestão nesta preparação.

Se houver regressão, a referência anterior é
`c5e1d18373495fac54421656cc9d11df4d3c873a`. Reverter o commit integrado por PR e
acompanhar o deploy restaura a versão anterior do aplicativo, sem desfazer
dados de usuários.
