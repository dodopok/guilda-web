# Integrações

## WhatsApp pelo YCloud (provedor escolhido para Porto)

O YCloud é parceiro oficial da Meta, conecta um número que já está no aplicativo WhatsApp Business por **coexistência** e repassa o custo das mensagens da Meta sem margem no plano gratuito. Na Guilda ele é um modo do canal (`ycloud`), ao lado da Cloud API direta, e passa pelas **mesmas travas**: consentimento, `WHATSAPP_ALLOW_REAL_SEND=true`, credenciais completas, coexistência registrada, modelo aprovado e, em modo de teste, só números da lista.

### Contrato (conferido na documentação do YCloud em 23/09/2026)

- **Envio**: `POST {YCLOUD_API_BASE_URL}/v2/whatsapp/messages/sendDirectly` com cabeçalho `X-API-Key`. Corpo: `from` (número da igreja em E.164), `to` (E.164), `type: "template"`, `template` no mesmo formato da Cloud API e `externalId` com o id da mensagem na fila da Guilda. A resposta traz `id` (guardado como identificador do provedor) e `status`; `status: "failed"` com 200 é tratado como falha (temporária quando `whatsappApiError.is_transient`). HTTP 5xx e 429 voltam para a fila com espera crescente.
- **Webhook**: `POST /api/v1/webhooks/ycloud`. Cabeçalho `YCloud-Signature: t={unix},s={hex}` com `s = HMAC-SHA256(segredo do endpoint, "{t}.{corpo bruto}")`; a Guilda recusa assinatura errada e horário com mais de 5 minutos de diferença. Eventos usados: `whatsapp.message.updated` (`whatsappMessage.id`, `status` sent/delivered/read/failed, `errorCode`, `errorMessage`, horários) e `whatsapp.inbound_message.received` (`whatsappInboundMessage.from`, `to`, `text.body`), para PARAR. O canal é achado pelo número da igreja (`whatsappMessage.from` ou `whatsappInboundMessage.to`); cada número só pode estar em uma igreja. O `id` do evento evita processamento duplicado.

### Como ligar (coordenação)

1. No YCloud: criar a chave em *Developers → API Keys*; criar o endpoint de webhook com a URL mostrada na tela "Canal do WhatsApp" e os dois eventos acima; guardar o segredo do endpoint.
2. Na Guilda, tela "Canal do WhatsApp": escolher "Canal oficial pelo YCloud", informar o número, a chave e o segredo (ficam cifrados e nunca voltam ao navegador). Deixar o **modo de teste** ligado com um ou dois números de quem autorizou.
3. Cadastrar os modelos no YCloud (*WhatsApp → Templates*) exatamente como a tela do canal mostra (nome, categoria, idioma pt_BR, texto e, para cada variável, o **nome** e o **exemplo**); marcar como aprovados na Guilda quando a Meta aprovar. Ver "Modelos de mensagem" abaixo.
4. Com `WHATSAPP_ALLOW_REAL_SEND=true` no servidor, enviar um lembrete de teste, conferir que chegou e que o aplicativo WhatsApp Business continua enviando e recebendo no mesmo número; então registrar a comprovação de coexistência.
5. Só depois desligar o modo de teste.

### Não validado

1. Envio real pelo YCloud e chegada dos webhooks (sem credenciais nesta implementação; testado por contrato em `tests/services/whatsapp.test.ts`).
2. Formato exato do corpo de erro HTTP do YCloud: a leitura é tolerante (`error.code`, `error.message`, `error.whatsappApiError`) e cai no código HTTP.
3. Se o YCloud envia `whatsappMessage.from` em todos os eventos de estado (a documentação mostra o objeto `WhatsappMessage` completo); se não enviar, o evento é recusado com 401 e aparece nos registros do YCloud.

## Modelos de mensagem

Lições da primeira submissão (convite e senha rejeitados; YCloud recusou `{{1}}`):

- **Variáveis nomeadas.** Todos os modelos de utilidade usam variáveis com nome (`{{nome}}`, `{{igreja}}`, `{{link}}`…), e cada uma é cadastrada com um exemplo. O envio informa `parameter_name` de cada variável (Cloud API e YCloud).
- **Senha é autenticação, e autenticação só leva código.** A Meta recusa como utilidade qualquer mensagem de senha ou acesso, e o modelo de autenticação não aceita link nem texto livre: é o texto padrão da Meta com o código e o botão "Copiar código". Por isso "Esqueci minha senha" agora envia **um código de 6 dígitos** (`guilda_codigo`, validade de 10 minutos, 5 tentativas, um pedido a cada 2 minutos); a pessoa digita o código no app e cria a senha nova. O código vai também no botão (componente `button`, `sub_type: url`, índice 0), como a Meta exige.
- **Convite é utilidade sem falar em senha.** O texto virou um aviso de inclusão na escala com o link individual ("…incluiu você na escala… Por este link você vê suas tarefas e confirma presença"), sem as palavras senha, acesso, login ou código. A criação da senha acontece na página do link.
- A coordenação **não** reenvia acesso de quem já tem conta (não pode trocar a senha de ninguém): a própria pessoa usa "Esqueci minha senha".
- Códigos nunca aparecem no painel, nem em simulação. Fora de produção, o código simulado vai só para o log do servidor.
- A migração `0005` voltou para "rascunho" a situação dos modelos guardada nas igrejas: os textos mudaram e precisam ser submetidos de novo.

**Versão 2 (dez/2026).** Na Porto a Meta pôs `guilda_convite`, `guilda_leitura`, `guilda_escala_alterada` e `guilda_aviso_coordenacao` em Marketing. Os substitutos são `guilda_cadastro_aprovado_v2`, `guilda_leitura_v2`, `guilda_escala_alterada_v2` e `guilda_aviso_coordenacao_v2`, todos de utilidade: falam de uma tarefa ou cadastro específico da pessoa, sem tom de convite, e **nenhum termina em variável** (o link fica no meio da frase, como o YCloud recomenda). Cada um mantém exatamente as variáveis e a ordem do antigo, então a igreja troca o nome em Configurações › WhatsApp quando o novo for aprovado, sem janela de mensagens quebradas.

Se a Meta ainda recategorizar o convite, a saída é transformá-lo em aviso sem link (a pessoa entra pelo site com o celular e recebe um código), o que não exige mudança no banco.

## WhatsApp (Cloud API direta)

### O que está implementado

- **Canal por igreja** (`whatsapp_channels`): modo `disabled`, `simulation` ou `cloud_api`; phone number ID, WABA ID, token de acesso e app secret cifrados; token de verificação do webhook guardado como hash; modo de teste com lista de números; situação de cada modelo de mensagem; registro da comprovação de coexistência (quem, quando, como).
- **Fila única** (`outbound_messages`) com chave de idempotência por igreja. Motivos de bloqueio visíveis: sem telefone, sem consentimento, canal desativado, envio real desligado no servidor, credenciais incompletas, coexistência não comprovada, modelo não aprovado, número fora da lista de teste.
- **Envio** por `POST {graph}/{versão}/{phone-number-id}/messages` com mensagem do tipo `template` e parâmetros de corpo. Parâmetros são limpos de quebras de linha e espaços repetidos (a Cloud API os rejeita). Erros temporários (5xx, 429, limites 130429/131048/131056…) voltam à fila com espera de 1, 5, 15 e 60 minutos até 5 tentativas; erros definitivos ficam como falha com o código da Meta. Mensagem presa em envio vira "incerta" e não é reenviada sozinha.
- **Webhook** `POST /api/v1/webhooks/whatsapp`: assinatura `X-Hub-Signature-256` obrigatória com o app secret do canal, estados `sent → delivered → read` sem regressão, `failed` com motivo, eventos duplicados ignorados, resposta "PARAR/SAIR/STOP" revoga o consentimento. `GET` responde ao desafio `hub.challenge`.
- **Nunca cai na simulação**: com o canal em `cloud_api` e algum requisito faltando, a mensagem fica bloqueada com o motivo. Simulação só acontece no modo `simulation`, com estado próprio ("Simulada — não enviada"), faixa permanente na interface e identificador `sim-…`.
- **Modelos** (em `server/services/messaging/templates.ts` e na tela do canal): boas-vindas à escala, código para nova senha, pedido de indisponibilidade, lembrete semanal, correção de lembrete, escala publicada, escala alterada, pedido de troca, músicas do culto, aviso de leitura e aviso à coordenação. Ver "Modelos de mensagem".

### Testado

- Contrato por teste automatizado (`tests/services/whatsapp.test.ts`): formato exato do payload, URL e cabeçalho `Authorization`, cada motivo de bloqueio, reenvio controlado, falha temporária × definitiva, assinatura do webhook, idempotência e ordem dos estados, PARAR e verificação do webhook.
- Fluxo completo em simulação pela interface (`tests/e2e`).

### Não validado (depende de acesso externo)

1. **Coexistência do número atual de Porto**. Pela documentação da Meta (integração de usuários do aplicativo WhatsApp Business, também chamada de coexistência), é preciso passar pelo Embedded Signup de um **Tech Provider ou Solution Partner**, usar o aplicativo 2.24.17 ou mais novo e sincronizar o histórico em até 24 horas. Recursos que mudam no aplicativo após a integração incluem: listas de transmissão ficam somente leitura; mensagens temporárias, de visualização única e localização em tempo real deixam de funcionar em conversas individuais; a vazão fica fixa em 20 mensagens por segundo. **Nenhuma migração ou conexão do número foi feita.** Não use o cadastro comum de número da Cloud API com o número de Porto: ele remove o número do aplicativo.
2. Aprovação dos modelos na Meta (textos prontos na tela do canal).
3. Um envio real para número de teste que autorizou, com o aplicativo ainda funcionando no mesmo número.
4. Entrega real de webhooks (URL pública com HTTPS e assinatura do app).
5. Custos e limites da conta (consultar no painel da Meta com o volume real).

Até esses itens serem comprovados e registrados na tela "Canal do WhatsApp", a integração fica **implementada e testada por contrato, mas não validada com a Meta**.

## Liturgics (a liturgia do culto)

A Guilda guarda **quem** serve; o Liturgics guarda **o que** se diz. A Guilda não tem mais roteiro,
modelos, repertório nem chave do Estêvão: toda a liturgia vem da nuvem do Liturgics (Liturgics+), que
por sua vez busca no Estêvão o "Sobre este domingo" e as datas-chave do ano.

- **Ligar:** no Liturgics, quem é dono da paróquia abre Configurações › Conta e plano › Guilda e cria
  um código `lgi_…`. Na Guilda, Configurações › Liturgia, a coordenação cola o código. Ele fica cifrado
  (`churches.liturgics_key`); só os 4 últimos caracteres aparecem. Desligar no Liturgics corta o acesso
  na hora.
- **O que a Guilda lê:** `GET /v1/integration/services?from&to` (cultos preparados),
  `/services/:id` (partes com o texto), `/parts` (partes que a paróquia usa), `/explanation/:date`
  ("Sobre este domingo") e `/key-dates/:year`. Contrato: `services/api/README.md` do Liturgics,
  "Integração com a Guilda". Endereço em `LITURGICS_API_URL`.
- **Funções ↔ partes:** cada função diz as partes que faz (`duties.part_keys`: `slot:first_reading`,
  `title:confissao`…). Ao ligar, a Guilda sugere as partes das funções que ainda não têm nenhuma e cria
  as funções só de pastores que faltarem (Absolvição, Eucaristia: preside/serve, Bênção e despedida),
  habilitando quem tem papel de pastor.
- **Quem faz cada parte:** uma pessoa na função faz todas as partes dela; com mais pessoas, a 1ª parte
  presente no culto vai para a 1ª pessoa escalada, a 2ª para a 2ª. Parte sem pessoa aparece como falta
  para a coordenação, com o botão "Uma vaga por parte".
- **Culto ↔ culto:** escolhido à mão (`services.liturgics_service_id`), senão o do mesmo dia e hora,
  senão o único do dia; com dois no dia, a coordenação escolhe.
- **Quem vê:** toda a equipe vê o culto inteiro; os nomes das outras pessoas só depois de publicar a
  escala do mês.
- **A escala vai para o Liturgics:** o trabalhador (`server/services/liturgics-sync.ts`) olha os cultos
  dos próximos 42 dias e, quando o culto de lá (revisão) ou a escala daqui mudou, grava a escala com
  `PUT /v1/integration/services/:id/roster` (`{ parts: [{ key, people: [{ name, status, pastor }] }],
  published }`). Os nomes aparecem no Preparar do Liturgics, com ✓ para quem confirmou e o aviso da
  bênção de ministro leigo. No documento da equipe, só com o mês publicado. Quem preside e quem serve
  a Eucaristia vão nas chaves `role:eucharist_presiding` / `role:eucharist_serving`. Trocar o culto
  de lá apaga a escala do antigo. O que foi mandado fica em `services.liturgics_sync_hash` e
  `liturgics_roster_target`; uma falha tenta de novo no ciclo seguinte.
- **Avisos de leitura e de músicas:** com o mês publicado, na semana do culto, entre 8h e 21h no fuso
  da igreja (o que ficar pronto fora disso sai às 8h) e depois que o culto foi marcado "Pronto para a
  equipe" no Preparar do Liturgics (`readyForTeamAt`), quem lê recebe `reading_notice` (parte e passagem). Quem está numa
  função com "recebe o aviso de músicas" recebe `music_notice`, quando todas as músicas foram
  escolhidas. Um aviso por pessoa, parte e passagem (ou lista de músicas): se mudar, sai outro.
- **Local e testes:** `pnpm liturgics:mock` sobe um Liturgics simulado (dados fictícios, aceita qualquer
  `lgi_`); o seed liga a igreja "porto" a ele.
