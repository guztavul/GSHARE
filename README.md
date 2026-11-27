# GSHARE

Compartilhamento de tela P2P, minimalista e interativo. Sem cadastro: crie uma sala, envie o link, transmita.

## Recursos

- **WebRTC ponto a ponto** — a mídia vai direto entre navegadores (criptografada via DTLS-SRTP). O servidor só faz a sinalização.
- **Áudio do sistema/aba** junto com a tela (quando o navegador permite).
- **Ponteiro laser** com rastro e nome, e **ping** com clique — todos veem onde você aponta.
- **Tinta efêmera** — rabiscos somem sozinhos após ~3s (ou ligue a tinta permanente). Cores por pessoa.
- **Reações** flutuantes (teclas `1`–`8`).
- **Chat** com histórico da sala, links clicáveis e indicador de digitação.
- **Qualidade ajustável** ao vivo: Texto nítido, Movimento (60fps), Máxima (1440p), Economia.
- **Trocar fonte** sem derrubar a transmissão.
- **Gravação local** (WebM) e **captura de imagem** (PNG) — incluindo as anotações.
- **Picture-in-picture**, tela cheia, estatísticas ao vivo (resolução, fps, bitrate, latência).
- **Convite instantâneo** — código curto (ex.: `K7M-2QX`), QR code, link copiado ao criar, WhatsApp e compartilhamento nativo.
- **Prévia da sala** na tela inicial: veja se está ativa, ao vivo ou trancada antes de entrar. Salas recentes com um clique.
- **Paleta de comandos** `Ctrl/⌘ + K` e atalhos de teclado.
- O anfitrião decide quem entra e quem pode transmitir; participantes pedem com um clique.

## Recursos da sala

**Entrada sempre aprovada.** A sala de espera vem ligada: o anfitrião aceita cada pessoa (com aviso sonoro), ou todos de uma vez com **Aceitar todos**. Quem cai e volta em até 20 s não precisa de nova aprovação.

**Voz e câmera.** Microfone para todos (`M`, ou segure `Espaço` para falar), câmera em bolha arrastável (`V`) e anel em quem está falando. O anfitrião pode desligar microfone/câmera dos participantes.

**Para quem assiste.**
- **Zoom local**: roda do mouse, pinça no celular, duplo clique; arraste para mover; `0` volta. Não afeta os outros.
- **Voltar 30s** (`←`): buffer local leve; revê o trecho perdido e volta ao vivo.
- **Mão levantada** (`H`) com aviso para anfitrião/apresentador, que pode baixá-la.
- **Enquetes** criadas pelo anfitrião ou apresentador, com resultado ao vivo e um voto por pessoa.

**Para quem apresenta** (botão de ajustes na barra):
- **Pausar** (`X`): congela a imagem para todos.
- **Borrar áreas** (`B`): regiões escolhidas saem ilegíveis antes de sair do seu computador (Chrome/Edge).
- **Holofote** (`O`): aproxima suavemente uma área na tela de todos.
- **Mapa de atenção** (`G`): calor de onde os espectadores estão olhando com o mouse (anônimo; cada um pode desligar no escudo).

**Anotações.** Caneta, seta, retângulo, nota adesiva e passos numerados (botão da caneta → ferramenta).

**Diferenciais.**
- **Quadro branco colaborativo** (`W`): quando ninguém transmite, a tela vira uma página 16:9 onde todos desenham, com setas, notas e passos. Fica salvo para quem entra depois (até ~6 mil pontos) e volta quando a transmissão termina.
- **Marca d'água contra vazamento** (anfitrião, no escudo): cada espectador vê o próprio nome, id e horário sobre a tela; também sai em capturas e gravações feitas pelo GSHARE.
- **Copiar texto da tela** (`Q`): selecione uma área da transmissão e o texto vai para a área de transferência. OCR (Tesseract.js, PT/EN) roda no navegador; nada é enviado. Os arquivos (~12 MB) ficam em `public/vendor/tesseract` e só baixam no primeiro uso.
- **Mini sala flutuante** (`U`): janela sempre por cima com a tela, chat, reações e campo de mensagem (Document Picture-in-Picture, Chrome/Edge).

**Momentos e resumo.** `N` marca um momento: cada pessoa salva a captura com anotações. No menu `⋯`, **Baixar resumo da sessão** gera um HTML com participantes, momentos (com imagens) e chat.

**Arquivos P2P.** Clipe no chat envia um arquivo direto entre navegadores (até 512 MB), sem passar pelo servidor.

**App e idiomas.** Instalável (PWA), tema claro/escuro e interface em português, inglês e espanhol.

## Segurança

**Anfitrião.** Quem cria a sala vira anfitrião (a chave fica só no navegador dele; se a conexão cair, ele volta como anfitrião). Se sair, o cargo passa para quem está há mais tempo. O anfitrião controla tudo pelo escudo na barra (tecla `K`):

- **Sala de espera**: cada entrada precisa ser aceita.
- **Trancar sala**: ninguém novo entra.
- **Quem transmite**: só o anfitrião (padrão) ou todos. Participantes pedem para transmitir e o anfitrião permite ou recusa.
- **Tinta/ponteiro, reações e chat** dos participantes: ligar/desligar.
- **Remover participante** e **liberar/revogar transmissão** (aba Pessoas); **encerrar a transmissão atual** (escudo).

As regras são aplicadas **no servidor** (`src/room-core.js`), não só na interface. Tranca e sala de espera sobrevivem a deploys e quedas (5 min de tolerância).

**Proteções do servidor.**
- Limite por conexão (mensagens, chat, reações); abuso contínuo derruba a conexão.
- Limite por IP: 30/min em `/api/room` e em novas conexões `/ws` (binding `LIMITER` no Cloudflare).
- WebSocket só aceita o próprio domínio (cabeçalho `Origin`); outros via `ALLOWED_ORIGINS`.
- Sinalização WebRTC só entre o apresentador e os demais; dados de tinta/ponteiro validados.
- A prévia da sala não expõe nomes.
- Cabeçalhos: CSP restrita (só scripts do próprio site), HSTS, `frame-ancestors 'none'`, `X-Frame-Options`, COOP e `Permissions-Policy`.

**Privacidade.**
- Mídia sempre criptografada entre os navegadores (DTLS-SRTP).
- **Aviso de gravação**: quando alguém grava pelo GSHARE, todos veem "Fulano está gravando". O aviso não impede gravação por outros programas.
- **Ocultar meu IP**: com TURN configurado, a conexão passa pelo relay e os outros não veem seu IP.
- **Código de verificação**: 4 emojis derivados das chaves DTLS dos dois lados. Compare por voz: iguais = ninguém (nem o servidor) interceptou a mídia.

**TURN do Cloudflare (opcional).** Crie uma chave em *Realtime → TURN* no painel e configure os secrets (o comando pede o valor):

```bash
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
```

As credenciais são temporárias (4 h) e entregues só a quem entrou numa sala, nunca em `/config.json`.

## Desempenho e estabilidade

- **Deploy sem queda**: o vídeo é P2P e continua enquanto o WebSocket reconecta. Cada aba guarda um token de retomada e volta com o mesmo id; ninguém "sai e entra" de novo.
- **Ausência tolerada**: quem cai fica 20 s como "reconectando…" antes de sair da sala (alarme do Durable Object). Sair pelo botão é imediato.
- **Recuperação de rede**: falhas usam ICE restart (troca de Wi-Fi/4G em ~1 s) antes de refazer a conexão.
- **Codec por conteúdo**: VP9/AV1 para texto (mais nítido por bit), H.264/VP8 no modo Movimento (hardware). O codec aparece nas estatísticas.
- **Baixa latência**: o espectador pede o menor buffer de vídeo (`jitterBufferTarget`).
- **Ponteiro leve**: até 20 mensagens/s, só quando o cursor se move; quem recebe interpola o movimento.
- **Camada de desenho sob demanda**: só redesenha quando algo muda ou anima.
- **Gravação eficiente**: gera quadro só quando o vídeo muda (ou há anotação animando).
- **Estatísticas a cada 2 s**, pausadas com a aba oculta; chat limitado a 200 itens na tela; `modulepreload` dos scripts.

## Atalhos

| Tecla | Ação |
|---|---|
| `S` | Compartilhar / parar |
| `P` | Ponteiro laser |
| `D` | Tinta |
| `E` | Limpar tinta de todos |
| `C` | Chat |
| `R` | Gravar |
| `T` | Capturar imagem |
| `F` | Tela cheia |
| `I` | Convidar (código, link, QR) |
| `K` | Segurança da sala |
| `M` / segurar `Espaço` | Microfone / aperte para falar |
| `V` | Câmera |
| `H` | Levantar a mão |
| `N` | Marcar momento |
| `←` | Voltar 30s |
| `0` `+` `-` | Zoom local |
| `X` | Pausar transmissão |
| `B` | Borrar área |
| `O` | Holofote |
| `G` | Mapa de atenção |
| `W` | Quadro branco |
| `Q` | Copiar texto da tela |
| `U` | Mini sala flutuante |
| `?` | Lista de atalhos |
| `L` | Copiar link |
| `1`–`8` | Reações |
| `Ctrl/⌘ + K` ou `?` | Paleta de comandos |
| `Esc` | Sair da ferramenta / fechar |

## Rodando

Requer Node.js 18+.

```bash
npm install
npm start
# http://localhost:3000
```

Modo desenvolvimento (reinicia ao salvar): `npm run dev`.

> `getDisplayMedia` exige contexto seguro: funciona em `localhost` ou sob **HTTPS** em produção.

## Configuração

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `MAX_PEERS` | `30` | Máximo de pessoas por sala |
| `ALLOWED_ORIGINS` | — | Outras origens aceitas no WebSocket, separadas por vírgula |
| `TURN_KEY_ID` / `TURN_KEY_API_TOKEN` | — | TURN do Cloudflare Realtime (credenciais efêmeras) |
| `TRUST_PROXY` | — | `1` para usar `X-Forwarded-For`/`CF-Connecting-IP` no limite por IP (Node atrás de proxy) |
| `ICE_SERVERS` | STUN do Cloudflare + Google | JSON com servidores ICE, ex.: `[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.exemplo.com:3478","username":"u","credential":"p"}]` |

Em redes corporativas ou NAT simétrico, a conexão P2P pode falhar sem um servidor **TURN** (ex.: [coturn](https://github.com/coturn/coturn) ou um serviço gerenciado). Configure-o em `ICE_SERVERS`.

## Deploy no Cloudflare (Workers + Durable Objects)

O projeto roda nativamente no Cloudflare: `worker.js` serve `public/` (Workers Static Assets) e cada sala é um Durable Object (`Room`) com WebSocket em hibernação. Funciona no plano gratuito (Durable Objects com SQLite).

**Opção A — pelo painel (Git):**
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository**.
2. Escolha `GSHARE`. Build command: vazio (ou `npm install`). Deploy command: `npx wrangler deploy`.
3. Deploy. Cada push na `main` publica de novo.

**Opção B — pela linha de comando:**

```bash
npm install
npx wrangler login
npm run cf:deploy
```

Teste local idêntico à produção: `npm run cf:dev` (http://localhost:8787).

TURN/ICE em produção: `npx wrangler secret put ICE_SERVERS` e cole o JSON.

> Não use **Cloudflare Pages** (só estático): o WebSocket de sinalização precisa do Worker.

## Deploy em host Node

Qualquer host Node com suporte a WebSocket e HTTPS (Render, Railway, Fly.io, VPS).

```bash
docker build -t gshare .
docker run -p 3000:3000 gshare
```

## Arquitetura

```
worker.js          Cloudflare Worker + Durable Object Room (sinalização por sala)
wrangler.toml      configuração do Cloudflare
src/room-core.js   regras da sala (anfitrião, permissões, limites) — usado pelo Worker e pelo Node
server.js          alternativa Node: HTTP estático + WebSocket (/ws)
public/
  index.html       SPA (landing + sala)
  styles.css       UI
  js/app.js        estado, sinalização, WebRTC da tela, UI, atalhos
  js/features.js   recursos plugáveis (voz, zoom, privacidade, replay, enquetes…)
  js/voice.js      malha P2P de voz/câmera/arquivos (perfect negotiation)
  js/viewport.js   zoom/arraste locais e holofote
  js/privacy.js    pausa e áreas borradas (Insertable Streams)
  js/replay.js     buffer local "voltar 30s"
  js/i18n.js       PT/EN/ES
  sw.js            service worker (PWA, rede primeiro)
  js/overlay.js    ponteiros, pings e tinta (coordenadas normalizadas ao vídeo)
  js/field.js      fundo interativo da landing
  js/icons.js      ícones SVG
```

Topologia: o apresentador abre uma `RTCPeerConnection` para cada espectador (malha 1→N). Ideal para até ~10–15 espectadores; acima disso, use um SFU.

## Licença

MIT
