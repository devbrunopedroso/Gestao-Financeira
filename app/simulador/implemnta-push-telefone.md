# Captura de compras pela notificação do banco (iPhone)

Como o ControlX transforma a notificação de compra do app do banco num lançamento,
sem Open Finance e sem digitar nada. Este documento descreve o que já está em
produção: o atalho do iPhone, a requisição que chega à API, como ela é
autenticada, lida, gravada, e o que acontece depois.

Stack de referência: NestJS 11 + TypeORM + MySQL 8. Nada aqui depende disso: a
ideia funciona em qualquer back.

---

## 1. Visão geral

```
 Banco ──notificação──▶️ iPhone (iOS 27+)
                           │  Automação "Notificação" do app Atalhos
                           │  (dispara sozinha, sem toque, para os apps de banco marcados)
                           ▼
                 Atalho "ControlX — Capturar compra"
                           │  monta um JSON com o texto da notificação
                           │  POST https://<api>/api/v1/finance/captures/inbound
                           │  Authorization: Bearer cx1.<produto>.<segredo>
                           ▼
                        API (síncrono, sem fila)
                           │ 1. autentica pela chave do aparelho  → dono + produto
                           │ 2. classifica o texto (leitores)     → não é compra? 200 "discarded", nada gravado
                           │ 3. INSERT com UNIQUE de dedupe       → repetida? 200 "duplicate"
                           │ 4. pós-processamento (não derruba o 200)
                           │      - registra o aparelho e a versão do atalho
                           │      - tenta lançar sozinha (cartão aprendido + loja conhecida)
                           │      - avisa no sino/push: "Compra lançada" ou "Compra a lançar"
                           ▼
                  Tela "A lançar" (Financeiro): Lançar · Ligar a uma despesa · Não é gasto
```

Decisões que moldaram tudo:

- **Tudo síncrono, sem fila.** Ler o texto é uma função pura (microssegundos) e
  gravar é um `INSERT`. Uma fila só acrescentaria Redis no caminho do dado
  pessoal e um ponto a mais de falha.
- **O que não é compra no cartão não é gravado em lugar nenhum**, nem no log.
  Texto de notificação de banco é dado pessoal.
- **Idempotência só no banco** (`UNIQUE`), nunca por "confere e grava".
- **Leitores extensíveis:** hoje só existe o de compra no cartão (crédito e
  débito). Pix, recebimento e boleto entram como leitor novo, sem mexer na rota,
  na chave, na tela nem no dedupe.

---

## 2. O lado do iPhone: automação + atalho

### 2.1 Pré-requisitos

- **iOS 27 ou mais novo**: é a versão que trouxe o gatilho "Notificação" no app
  Atalhos. Em iOS antigo o gatilho nem aparece.
- A automação aceita **vários apps numa só** ("do app Inter ou 99Pay +"). Uma
  automação, com os apps de banco marcados.
- Interruptores da automação: **"Automação" ligado** (roda sozinha) e
  **"Notificar" desligado**. Pedir um toque a cada compra mataria a ideia.
- A automação viaja junto com o atalho compartilhado pelo link do iCloud: o
  setup vira "instalar o atalho e escolher os bancos no gatilho".

### 2.2 As ações do atalho

| # | Ação | Resultado |
|---|---|---|
| 1 | **Receber** a entrada da automação ("Se não houver entrada: Parar") | a notificação |
| 2 | **Texto** com pergunta de importação "Cole a chave do ControlX" | `Chave` |
| 3 | **Texto** com pergunta de importação "Endereço do ControlX" (padrão: a URL de produção da rota) | `URL` |
| 4 | App, Título, Subtítulo e Corpo da entrada | `App`, `Titulo`, `Subtitulo`, `Corpo` |
| 5 | Data da notificação (ou **Data Atual**) → **Formatar Data** em ISO 8601 **com segundos e fuso** | `Notificada` |
| 6 | **Obter Detalhes do Dispositivo** › Versão do Sistema | `iOS` |
| 7 | **Texto** `1` | `VersaoAtalho` (sobe quando o atalho muda) |
| 8 | **Dicionário** com `app`, `title`, `subtitle`, `body`, `notifiedAt`, `iosVersion`, `shortcutVersion` | o corpo |
| 9 | **Obter Conteúdo do URL**: `POST`, headers `Authorization: Bearer <Chave>` e `Content-Type: application/json`, corpo JSON = Dicionário | envia |
| 10 | Nenhuma ação de mostrar | roda em silêncio |

A chave e a URL são "perguntas de importação": quem instala o atalho cola a
própria chave na hora, e o atalho publicado no iCloud não leva segredo nenhum.

---

## 3. A requisição

### 3.0 Como ela chega, inteira

É o que a API recebe do atalho, byte a byte, numa compra no PagBank (a chave e o
final do cartão são fictícios):

```http
POST /api/v1/finance/captures/inbound HTTP/1.1
Host: api.controlx.com.br
Authorization: Bearer cx1.controlx.3f9a0c7e1b2d4a6f8c0e2b4d6f8a1c3e5b7d9f0a2c4e6b8d
Content-Type: application/json
Accept: */*
User-Agent: Shortcuts/2700 CFNetwork/3826 Darwin/27.0.0
Content-Length: 318

{
  "app": "PagBank",
  "title": "✅ Compra APROVADA",
  "subtitle": "",
  "body": "Compra APROVADA de R$ 17,00 em CONDOR CAMPO COMPRIDO    CURITIBA BR no cartão final 1234 em 11/11 às 13:23. Para mais informações, acesse sua fatura.",
  "notifiedAt": "2026-11-11T13:23:05-03:00",
  "iosVersion": "27.0",
  "shortcutVersion": "1"
}
```

Não há `Cookie` nem `Origin`. O `User-Agent` é o do Atalhos e não é usado para
nada.

A resposta:

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{ "outcome": "captured" }
```

O mesmo pedido em `curl`, para testar sem o iPhone:

```bash
curl -X POST "https://api.controlx.com.br/api/v1/finance/captures/inbound" \
  -H "Authorization: Bearer cx1.controlx.<48 hex da sua chave>" \
  -H "Content-Type: application/json" \
  -d '{
    "app": "PagBank",
    "title": "✅ Compra APROVADA",
    "subtitle": "",
    "body": "Compra APROVADA de R$ 17,00 em CONDOR CAMPO COMPRIDO    CURITIBA BR no cartão final 1234 em 11/11 às 13:23. Para mais informações, acesse sua fatura.",
    "notifiedAt": "2026-11-11T13:23:05-03:00",
    "iosVersion": "27.0",
    "shortcutVersion": "1"
  }'
```

E o que a API extrai desse corpo e grava na linha da compra:

```json
{
  "ownerId": "<id da pessoa, tirado da chave>",
  "deviceKeyId": "<id da chave>",
  "appKey": "pagbank",
  "appName": "PagBank",
  "kind": "credit",
  "amount": 17.0,
  "installmentCount": null,
  "cardLast4": "1234",
  "merchantRaw": "CONDOR CAMPO COMPRIDO CURITIBA BR",
  "storeName": "Condor Campo Comprido",
  "notifiedAt": "2026-11-11T16:23:05.000Z",
  "occurredOn": "2026-11-11",
  "rawText": "✅ Compra APROVADA\nCompra APROVADA de R$ 17,00 em CONDOR CAMPO COMPRIDO    CURITIBA BR no cartão final 1234 em 11/11 às 13:23. Para mais informações, acesse sua fatura.",
  "dedupeHash": "<sha256 de 64 hex>",
  "status": "pending",
  "iosVersion": "27.0",
  "shortcutVersion": "1"
}
```

### 3.1 Rota

```
POST /api/v1/finance/captures/inbound
Authorization: Bearer cx1.controlx.3f9a0c…(48 hex)
Content-Type: application/json
```

Sem cookie, sem sessão e **sem `Origin`** (o Atalhos não manda). O produto (qual
banco de dados/tenant) vem **de dentro da chave**.

### 3.2 Corpo de exemplo

```json
{
  "app": "PagBank",
  "title": "✅ Compra APROVADA",
  "subtitle": "",
  "body": "Compra APROVADA de R$ 17,00 em CONDOR CAMPO COMPRIDO    CURITIBA BR no cartão final 1234 em 11/11 às 13:23. Para mais informações, acesse sua fatura.",
  "notifiedAt": "2026-11-11T13:23:05-03:00",
  "iosVersion": "27.0",
  "shortcutVersion": "1"
}
```

Outro texto real (Inter, nome e final trocados):

```json
{
  "app": "Inter",
  "title": "Compra no crédito",
  "subtitle": "",
  "body": "Olá, Fulano. Você acaba de comprar R$ 141,16 em POSTO LINHA VERDE LTDA. A compra foi no crédito nacional, com o cartão final 5678.",
  "notifiedAt": "2026-11-11T18:02:41-03:00",
  "iosVersion": "27.0",
  "shortcutVersion": "1"
}
```

### 3.3 Validação dos campos

| Campo | Obrigatório | Regra | Por quê |
|---|---|---|---|
| `app` | sim | string, 1–80 | o app que notificou; vira a chave do aprendizado (`nubank`, `itau`) |
| `title` | sim | string, até 200 (pode ser vazia) | |
| `subtitle` | não | string, até 200 | |
| `body` | sim | string, 1–1000 | |
| `notifiedAt` | sim | ISO 8601 estrito **com fuso**: `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z\|[+-]\d{2}:?\d{2})$` | sem o fuso, o servidor em UTC leria 3 horas fora; o ISO "semana" (`2026-W45-3`) o `Date` não lê |
| `iosVersion` | sim | string, 1–20 | aparece na lista de aparelhos |
| `shortcutVersion` | sim | string, 1–20 | atalho velho gera aviso para atualizar |

Os tetos de texto somam 1.402 caracteres: cabem na coluna `raw_text varchar(1500)`.
O **dono não vem no corpo**: sai da chave.

### 3.4 Respostas

| Status | Corpo | Quando |
|---|---|---|
| `200` | `{ "outcome": "captured" }` | era compra e virou item de A lançar |
| `200` | `{ "outcome": "discarded" }` | não era compra no cartão (ou veio de app de mensagem): **nada gravado** |
| `200` | `{ "outcome": "duplicate" }` | a mesma notificação já tinha chegado |
| `400` | erro de validação | corpo fora do contrato |
| `401` | `"Chave do aparelho inválida"`, **sempre o mesmo corpo** | formato errado, produto desconhecido, revogada, escopo errado, pessoa inativa, licença vencida, permissão retirada |
| `429` | | passou do limite (seção 4.4) |

O `discarded` é 200 de propósito: para o atalho, "recebi e não era compra" é
sucesso. Qualquer outra coisa faria o iPhone mostrar erro a cada Pix.

---

## 4. Autenticação: a chave do aparelho

O Atalhos não tem como fazer login com senha e 2FA, então cada iPhone recebe uma
**chave própria**, como um token de API pessoal.

### 4.1 Formato

```
cx1.<produto>.<48 caracteres hex>
 │      │          └─ 24 bytes aleatórios (crypto.randomBytes)
 │      └─ o tenant/produto: [a-z0-9_-]{1,40}
 └─ versão do formato
```

Regex estrita: `^cx1\.([a-z0-9_-]{1,40})\.([0-9a-f]{48})$`. No header:
`^Bearer (cx1\.…)$`. Um header que **parece** chave (`Bearer cx1.` com qualquer
caixa) e não casa o formato responde 401, e nunca cai no caminho do JWT.

### 4.2 Ciclo de vida

- **Criar** (`POST /device-keys`, com sessão normal, no app): grava só o
  `sha256` do token; o token aparece **uma vez**, na resposta
  (`Cache-Control: no-store`).
- **Escopo**: a chave é de um uso só (`finance-capture`). A mesma chave não abre
  outras rotas.
- **Teto de 5 chaves por pessoa e escopo** (um por aparelho). O teto é seguro
  com `SELECT … FROM users WHERE id = ? FOR UPDATE` antes de contar. Lock nas
  linhas das chaves deu deadlock.
- **Trocar**: gera token novo e mantém a linha (o `id` fica, o histórico também).
- **Revogar**: apaga. As duas operações vão para a auditoria, sem o hash.
- **Reset de senha ou de 2FA apaga todas as chaves** da pessoa.
- O "último uso" é carimbado no máximo a cada 5 minutos.

### 4.3 Na rota

Um decorator marca a rota como "só chave do aparelho" (`@DeviceKeyRoute({ scope,
permission })`): recusa JWT e cookie, confere o escopo e a permissão
(`finance:create`) **na hora da chamada**, então a permissão retirada derruba a
chave na chamada seguinte. A rota também aceita quem está com troca de senha
pendente: a automação não tem como trocar a senha, e recusar ali perderia a
compra em silêncio.

### 4.4 Limites de taxa

- **20 por minuto por chave**: o tracker do throttler é `dk:` + sha256 da chave,
  não o IP.
- **120 por minuto por IP** para toda chave bem formada. Sem isso, quem inventa
  uma chave nova a cada tentativa ganharia um contador novo a cada vez. O valor
  fica acima de 5 aparelhos mandando no limite de cada um.

---

## 5. A leitura do texto (classificação)

Função pura, sem banco, testável com texto real.

### 5.1 Pipeline

1. **App de mensagem é recusado antes de tudo**: WhatsApp, Telegram, Instagram,
   Messenger, Signal, Mail. O atalho já filtra os apps, mas a chave pode ser
   usada por outro cliente.
2. **Prepara o texto**: junta `title + subtitle + body`, normaliza (NFC), tira
   os acentos e gera duas versões. A `plain` (minúscula, espaços colapsados)
   serve para procurar sinais; a `folded` (caixa original) serve para recortar
   o nome da loja com os acentos de volta.
3. **Passa por uma lista de leitores**; o primeiro que aceita e consegue ler
   vence. Nenhum aceitou: `discarded`.

```ts
interface CaptureReader {
  accepts: (text: CaptureText) => boolean;          // porta barata
  read: (text: CaptureText) => CaptureReading | null; // null = faltou o valor
}

interface CaptureReading {
  kind: "credit" | "debit" | "unknown";
  amount: number;               // o TOTAL da compra
  installmentCount: number | null;
  cardLast4: string;            // "" quando não veio
  merchantRaw: string | null;   // como o banco escreveu, até 180
  storeName: string | null;     // normalizado ("Condor Campo Comprido"), até 120
}
```

### 5.2 O leitor de compra no cartão (genérico, sem regra por banco)

**Aceita** quando tem um sinal de compra **e** nenhuma recusa. Os dois testes
rodam no texto **sem o nome da loja**: "DEPOSITO SANTA FE" e "PIXEL GAMES" são
lojas, não depósito nem Pix.

- **Sinais** (precisa de um): `compra`/`comprar`; "aprovada" perto de
  "cartão/crédito/débito"; "crédito/débito … final 1234".
- **Recusas**: `pix`, `transferenc`, `ted`, `doc`, `boleto`, `recebid`,
  `você recebeu`, `deposit`, `estorn`, `cancelad`, `devoluc`, `recusad`, `negad`,
  `não aprovad`, `não autorizad`, `bloquead`, `fatura fechou/vence/disponível`,
  `pagamento da fatura/recebido/efetuado`, `saque`, `código/token de segurança`.

**Lê**:

| O quê | Como |
|---|---|
| Valor | primeiro `R$ 1.234,56` que **não** tem "limite", "saldo", "disponível" ou "fatura atual" até 20 caracteres antes |
| Parcelado | "em 3x de R$ 33,33" → o valor é da parcela, então grava **3 × 33,33 = 99,99**; parcelas por `em 3x`, `3 parcelas`, `parcelado em 3` |
| Final do cartão | `final 1234`, `final de 1234`, `terminado em 1234`, `**** 1234` |
| Crédito ou débito | "débito" → débito; "crédito" ou "fatura" → crédito; senão `unknown` (resolvido pelo cartão já aprendido) |
| Loja | começa depois de `em` / `no estabelecimento` / `local:` / `loja:` (pulando data e hora, como "em 08/11 14:32 FARMÁCIA K"); termina em `no cartão`, `,`, `. `, `final`, `aprovada`… O banco que põe a loja entre vírgulas logo depois do valor também é lido |

**Não lê** (vira `discarded`): compra sem `R$` (internacional em US$), R$ 0,00
(verificação do cartão) e valor acima de `decimal(14,2)`. O último é recusado
aqui para não estourar no `INSERT`.

Exemplo do PagBank acima → `{ kind: "credit", amount: 17.00, cardLast4: "1234",
storeName: "Condor Campo Comprido", installmentCount: null }`. O "fatura" do fim
do texto é o que diz que é crédito.

---

## 6. A gravação

### 6.1 Tabela `finance_captures` (o essencial)

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | char(36) | |
| `owner_id` | char(36) | **da chave**, nunca do corpo |
| `device_key_id` | char(36) null | **sem FK**: a chave revogada deixa a captura órfã |
| `app_key` / `app_name` | varchar(80) | `nubank` / "Nubank" |
| `kind` | enum(credit, debit, unknown) | valor novo entra no fim (ALTER in-place no MySQL 8) |
| `amount` | decimal(14,2) | o total |
| `installment_count` | tinyint null | |
| `card_last4` | char(4) default `''` | `''` e não NULL: o índice funciona com igualdade |
| `merchant_raw` / `store_name` | varchar(180) / varchar(120) | |
| `notified_at` | datetime(6) | |
| `occurred_on` | char(10) | o dia **no fuso de Brasília** (21h–24h em UTC já é amanhã) |
| `raw_text` | varchar(1500) null | título + subtítulo + corpo, para a pessoa conferir; fora da auditoria |
| `dedupe_hash` | char(64) | ver 6.2 |
| `status` | enum(pending, posting, posted, linked, dismissed) | |
| `expense_id` | char(36) null, UNIQUE | uma despesa serve a uma captura só |
| `auto_posted`, `posted_as_suggested`, `edited_fields` | | métricas do lançamento automático |
| `ios_version`, `shortcut_version` | varchar(20) | |

Índices: `UNIQUE (owner_id, dedupe_hash)`, `UNIQUE (expense_id)`,
`(owner_id, status, notified_at, id)` para a lista e
`(owner_id, app_key, card_last4, kind, notified_at)` para o "cartão parou".

A linha **nunca é apagada**, nem depois de resolvida: ela é a memória do dedupe.

### 6.2 Dedupe

```
dedupe_hash = sha256(JSON.stringify([appKey, title, subtitle ?? "", body, notifiedAt truncado no segundo, em UTC ISO]))
```

- `JSON.stringify`, e não concatenar com separador: um separador dentro do
  texto deslocaria os campos e colidiria.
- `INSERT … ` e, se o `UNIQUE` estourar, a resposta é `duplicate`. Não existe
  "SELECT antes".
- O hash segura **a mesma notificação entregue duas vezes** (mesmo texto e
  mesmo segundo). Dois cafés de R$ 5,00 na mesma padaria chegam em segundos
  diferentes e viram duas capturas, como deve ser.
- A repetição real (a mesma compra notificada de novo, minutos depois) não some
  em silêncio: na tela, a segunda aparece com a despesa da primeira como
  candidata, marcada "veio de outra captura".

### 6.3 O horário

- `notifiedAt` fora da janela (mais de **1 dia** no passado ou mais de
  **5 minutos** no futuro, por relógio errado) grava o **instante da chegada**.
- O **hash usa o valor como veio**, não o ajustado: o reenvio do mesmo POST tem
  de bater.

---

## 7. Depois de gravar (nada daqui derruba o 200)

A compra já está gravada e o atalho não reenvia; então cada etapa abaixo tem o
próprio `try/catch`, e o log leva **só o código do erro**. A mensagem do MySQL
pode citar o valor da linha.

1. **Aparelho**: grava a chegada (versão do iOS, versão do atalho, última
   captura) para a lista de aparelhos na conta.
2. **Atalho desatualizado** (`shortcutVersion` menor que o esperado): um aviso
   **por queda**. A reserva é um `UPDATE … WHERE outdated_notified_at IS NULL`
   antes de publicar, para duas chegadas simultâneas publicarem um aviso só. A
   reserva é devolvida se a publicação falhar, e a próxima chegada em dia
   rearma e marca o aviso como lido.
3. **"A captura parou"**: se a Open Finance (Pluggy) vê **3 compras de crédito**
   depois da última captura daquele app e final, avisa. IOF, anuidade, juros,
   multa e tarifa não contam. A próxima captura daquele cartão fecha o aviso.
4. **Teste ao vivo**: evento de websocket `capture:received` com
   `{ app, outcome }`, sem o texto. A tela de configuração mostra "Chegou do
   Nubank" na hora.
5. **Lançamento automático**: lança sozinha quando o cartão (app + final + tipo)
   já foi aprendido, a loja tem categoria e não há despesa parecida no mesmo
   dia. O vencimento sai do ciclo da fatura do cartão.
6. **Aviso no sino e no push**: "Compra lançada · R$ 17,00 · Condor", ou "Compra
   a lançar". Sai depois do `INSERT`, nunca dentro da transação.

---

## 8. A tela "A lançar"

Cada captura pendente chega **pré-preenchida**:

- **Forma de pagamento** pelo cartão aprendido: tabela
  `finance_capture_cards (owner, app_key, card_last4, kind) → payment_method_id`
  (e a conta de saída no débito). O primeiro Lançar de cada cartão ensina, e
  vale o último usado. O `kind` entra na chave porque o Nubank usa o mesmo
  final no crédito e no débito.
- **Categoria** pela última usada naquela loja.
- **Candidatos a "já lançada"**: despesas de **valor igual no mesmo dia**,
  porque a notificação chega na hora da compra, inclusive as que vieram de
  outro módulo (o abastecimento lançado em Veículos).

Ações:

- **Lançar**: cria a despesa pelo serviço de sempre. A reserva é por `UPDATE
  status='posting' WHERE status='pending'` (dois toques não criam duas
  despesas), e a reserva volta se a criação falhar. Uma reserva presa há mais
  de 2 minutos aparece como "travada", com Tentar de novo.
- **Ligar**: vincula a uma despesa que já existe. O `UNIQUE (expense_id)`
  decide a corrida.
- **Não é gasto**: descarta, com motivo.
- Excluir a despesa, de onde for, devolve a captura a pendente.

---

## 9. Privacidade e retenção

- O descartado não toca o banco nem o log.
- O controller não loga o corpo; o log de erro leva só o código.
- `raw_text` fica fora da auditoria, é zerado ao resolver, e uma rotina diária
  (3h30) apaga o das pendentes com mais de **30 dias**.
- Dono e produto saem da chave; o corpo não escolhe de quem é a compra.
- Chave guardada só como `sha256`, mostrada uma vez, revogável, e apagada no
  reset de senha e de 2FA.

---

## 10. Armadilhas que já apareceram

| Armadilha | O que fazer |
|---|---|
| Corpo vazio com o iPhone bloqueado | a pré-visualização da notificação do app do banco precisa estar em **"Sempre"** (o padrão é "Quando Desbloqueado") |
| Data sem fuso | exigir o fuso na validação; "Formatar Data" do Atalhos em ISO 8601 |
| Limite/saldo na mesma frase ("…Limite disponível R$ 2.300,00") | olhar até 20 caracteres antes do `R$` e pular |
| Loja com palavra de recusa no nome ("PIXEL GAMES") | testar recusas e sinais **sem** o nome da loja |
| Parcelado | gravar o total (parcelas × valor da parcela) |
| Compra internacional | sem `R$` não lê; fica com a Open Finance |
| R$ 0,00 | verificação do cartão, não é gasto |
| Fuso 21h–24h | o dia da compra é o local, não o UTC |
| Android | não há Atalhos; a tela esconde o assistente, e a lista de compras continua |
| Atalho novo | subir a versão no atalho e no servidor; o aparelho velho recebe o aviso de atualizar |

---

## 11. Para replicar, o mínimo

1. Um token de aparelho por pessoa (hash no banco, mostrado uma vez, com escopo
   e revogável), com o tenant dentro do token se o projeto for multi-tenant.
2. A rota `POST …/inbound`, que só aceita esse token, com limite por token e
   por IP.
3. O contrato do corpo da seção 3.3, com `notifiedAt` obrigatório e com fuso.
4. A classificação como **lista de leitores** de função pura, testada com
   notificações reais de cada banco que se quer cobrir.
5. A tabela com `UNIQUE (owner_id, dedupe_hash)`, gravada num `INSERT` só.
6. Resposta 200 com `captured` / `discarded` / `duplicate`.
7. Efeitos (aviso, websocket, lançamento automático) **depois** de gravar, sem
   derrubar a resposta.
8. O atalho do iPhone com a chave e a URL como perguntas de importação,
   publicado por link do iCloud, e a automação de Notificação com os apps de
   banco marcados.