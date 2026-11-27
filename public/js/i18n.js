// Idiomas: Português (base), English, Español.
// O texto da interface é escrito em português; este módulo traduz:
//  - chamadas t('texto') no código;
//  - automaticamente qualquer texto/atributo que aparece na página (MutationObserver),
//    exceto conteúdo de usuário (chat, nomes) marcado com translate="no".

export const LANGS = ['pt', 'en', 'es'];
let lang = (() => {
  const saved = localStorage.getItem('gshare:lang');
  if (LANGS.includes(saved)) return saved;
  const nav = (navigator.language || 'pt').slice(0, 2).toLowerCase();
  return LANGS.includes(nav) ? nav : 'en';
})();

// [pt]: [en, es]
const T = {
  // landing
  'compartilhe sua tela em um clique': ['share your screen in one click', 'comparte tu pantalla en un clic'],
  'p2p · sem cadastro · criptografado': ['p2p · no sign-up · encrypted', 'p2p · sin registro · cifrado'],
  '// compartilhamento de tela': ['// screen sharing', '// compartir pantalla'],
  'Mostre.': ['Show it.', 'Muéstralo.'],
  'Não explique.': ["Don't explain.", 'No lo expliques.'],
  'Abra uma sala, envie o link e comece a transmitir. Quem assiste pode apontar, rabiscar e reagir direto na sua tela — em tempo real.':
    ['Open a room, send the link and start streaming. Viewers can point, draw and react right on your screen — in real time.',
      'Abre una sala, envía el enlace y empieza a transmitir. Quien mira puede señalar, dibujar y reaccionar en tu pantalla — en tiempo real.'],
  'Criar sala': ['Create room', 'Crear sala'],
  'Entrar': ['Join', 'Entrar'],
  'ABC-123 ou link': ['ABC-123 or link', 'ABC-123 o enlace'],
  'Código ou link da sala': ['Room code or link', 'Código o enlace de la sala'],
  'WebRTC ponto a ponto': ['Peer-to-peer WebRTC', 'WebRTC punto a punto'],
  'Ponteiros e tinta efêmera': ['Pointers and ephemeral ink', 'Punteros y tinta efímera'],
  'Gravação e captura locais': ['Local recording and capture', 'Grabación y captura locales'],
  'Atalhos e paleta': ['Shortcuts and palette', 'Atajos y paleta'],
  '// recentes': ['// recent', '// recientes'],
  'Sala vazia — ao entrar, você a cria': ['Empty room — joining creates it', 'Sala vacía — al entrar, la creas'],
  'Ao vivo': ['Live', 'En vivo'],
  'Sala ativa': ['Active room', 'Sala activa'],
  'trancada pelo anfitrião': ['locked by the host', 'cerrada por el anfitrión'],
  'entrada com aprovação': ['approval required', 'entrada con aprobación'],
  'Código inválido — use 3 a 32 letras, números ou hífens': ['Invalid code — use 3 to 32 letters, numbers or hyphens', 'Código inválido — usa de 3 a 32 letras, números o guiones'],
  // entrar
  'Como você quer aparecer?': ['How should we call you?', '¿Cómo quieres aparecer?'],
  'Sua sala está pronta': ['Your room is ready', 'Tu sala está lista'],
  '// nova sala criada': ['// new room created', '// nueva sala creada'],
  'Ao entrar, o link de convite é copiado automaticamente.': ['When you join, the invite link is copied automatically.', 'Al entrar, el enlace de invitación se copia automáticamente.'],
  'Seu nome': ['Your name', 'Tu nombre'],
  'Trocar cor': ['Change color', 'Cambiar color'],
  'Voltar': ['Back', 'Volver'],
  'Entrar na sala': ['Join room', 'Entrar a la sala'],
  'Aguardando o anfitrião…': ['Waiting for the host…', 'Esperando al anfitrión…'],
  'Esta sala tem sala de espera. Avisamos que você chegou.': ['This room has a waiting room. The host knows you are here.', 'Esta sala tiene sala de espera. Avisamos que llegaste.'],
  'Isso costuma levar um segundo.': ['This usually takes a second.', 'Esto suele tardar un segundo.'],
  'Conectando…': ['Connecting…', 'Conectando…'],
  // convite
  'Sala pronta.': ['Room ready.', 'Sala lista.'],
  'Convide alguém.': ['Invite someone.', 'Invita a alguien.'],
  'Ninguém transmitindo ainda.': ['Nobody is sharing yet.', 'Nadie transmite todavía.'],
  'Convide para a sala': ['Invite to the room', 'Invita a la sala'],
  'Quem tiver o código ou o link entra direto, sem cadastro.': ['Anyone with the code or link can join, no sign-up.', 'Quien tenga el código o el enlace entra directo, sin registro.'],
  'Compartilhe sua tela — ou chame mais gente com o código.': ['Share your screen — or invite more people with the code.', 'Comparte tu pantalla — o invita a más gente con el código.'],
  'Copiar link': ['Copy link', 'Copiar enlace'],
  'Copiar código': ['Copy code', 'Copiar código'],
  'Compartilhar minha tela': ['Share my screen', 'Compartir mi pantalla'],
  'Enviar…': ['Send…', 'Enviar…'],
  'aponte a câmera do celular': ['point your phone camera', 'apunta la cámara del móvil'],
  '// você é o primeiro aqui': ["// you're the first one here", '// eres el primero aquí'],
  'Link copiado': ['Link copied', 'Enlace copiado'],
  'Link de convite copiado — é só colar': ['Invite link copied — just paste it', 'Enlace de invitación copiado — solo pégalo'],
  // dock / ações
  'Compartilhar': ['Share', 'Compartir'],
  'Compartilhar tela': ['Share screen', 'Compartir pantalla'],
  'Parar': ['Stop', 'Detener'],
  'Parar transmissão': ['Stop sharing', 'Detener transmisión'],
  'Pedir para transmitir': ['Ask to share', 'Pedir para transmitir'],
  'Pedir ao anfitrião para transmitir': ['Ask the host to share', 'Pedir al anfitrión para transmitir'],
  'Trocar fonte': ['Switch source', 'Cambiar fuente'],
  'Ponteiro laser': ['Laser pointer', 'Puntero láser'],
  'Tinta': ['Ink', 'Tinta'],
  'Reagir': ['React', 'Reaccionar'],
  'Convidar': ['Invite', 'Invitar'],
  'Segurança': ['Security', 'Seguridad'],
  'Segurança da sala': ['Room security', 'Seguridad de la sala'],
  'Chat': ['Chat', 'Chat'],
  'Tela cheia': ['Full screen', 'Pantalla completa'],
  'Sair da sala': ['Leave room', 'Salir de la sala'],
  'Desativado pelo anfitrião': ['Disabled by the host', 'Desactivado por el anfitrión'],
  'Silenciar': ['Mute', 'Silenciar'],
  'Ligar microfone': ['Turn on mic', 'Activar micrófono'],
  'Silenciar microfone': ['Mute mic', 'Silenciar micrófono'],
  'segure Espaço para falar': ['hold Space to talk', 'mantén Espacio para hablar'],
  'Ligar câmera': ['Turn on camera', 'Activar cámara'],
  'Desligar câmera': ['Turn off camera', 'Apagar cámara'],
  'Levantar a mão': ['Raise hand', 'Levantar la mano'],
  'Baixar a mão': ['Lower hand', 'Bajar la mano'],
  'Mais: momentos, resumo, enquete, replay, gravar, tema, idioma': ['More: moments, recap, poll, replay, record, theme, language', 'Más: momentos, resumen, encuesta, replay, grabar, tema, idioma'],
  'Apresentação: qualidade, pausa, borrar, holofote': ['Presenting: quality, pause, blur, spotlight', 'Presentación: calidad, pausa, difuminar, foco'],
  // painel
  'Pessoas': ['People', 'Personas'],
  'Mensagem…': ['Message…', 'Mensaje…'],
  'Nenhuma mensagem ainda.': ['No messages yet.', 'Aún no hay mensajes.'],
  'Diga oi 👋': ['Say hi 👋', 'Saluda 👋'],
  'Fechar (C)': ['Close (C)', 'Cerrar (C)'],
  'Enviar': ['Send', 'Enviar'],
  'Enviar arquivo': ['Send file', 'Enviar archivo'],
  'Chat desativado pelo anfitrião': ['Chat disabled by the host', 'Chat desactivado por el anfitrión'],
  '(você)': ['(you)', '(tú)'],
  'assistindo': ['watching', 'mirando'],
  'pode transmitir': ['can share', 'puede transmitir'],
  '● transmitindo': ['● sharing', '● transmitiendo'],
  'anfitrião': ['host', 'anfitrión'],
  'reconectando…': ['reconnecting…', 'reconectando…'],
  'Permitir transmitir': ['Allow sharing', 'Permitir transmitir'],
  'Revogar transmissão': ['Revoke sharing', 'Revocar transmisión'],
  'Remover da sala': ['Remove from room', 'Quitar de la sala'],
  'mão levantada': ['hand raised', 'mano levantada'],
  'microfone ligado': ['mic on', 'micrófono activo'],
  'câmera ligada': ['camera on', 'cámara activa'],
  // pedidos
  'quer entrar na sala': ['wants to join', 'quiere entrar'],
  'quer transmitir a tela': ['wants to share their screen', 'quiere transmitir su pantalla'],
  'Recusar': ['Decline', 'Rechazar'],
  'Aceitar': ['Accept', 'Aceptar'],
  'Permitir': ['Allow', 'Permitir'],
  'Aceitar todos': ['Accept all', 'Aceptar a todos'],
  // segurança
  'Controle da sala (anfitrião)': ['Room controls (host)', 'Control de la sala (anfitrión)'],
  'Sala de espera (aprovar entradas)': ['Waiting room (approve entries)', 'Sala de espera (aprobar entradas)'],
  'Trancar sala': ['Lock room', 'Cerrar sala'],
  'Destrancar sala': ['Unlock room', 'Abrir sala'],
  'Todos podem transmitir': ['Everyone can share', 'Todos pueden transmitir'],
  'Tinta e ponteiro dos outros': ["Others' ink and pointer", 'Tinta y puntero de los demás'],
  'Reações': ['Reactions', 'Reacciones'],
  'Microfone e câmera dos participantes': ["Participants' mic and camera", 'Micrófono y cámara de los participantes'],
  'Encerrar transmissão atual': ['End current share', 'Terminar transmisión actual'],
  'Sala': ['Room', 'Sala'],
  'Privacidade': ['Privacy', 'Privacidad'],
  'Verificação': ['Verification', 'Verificación'],
  'Ocultar meu IP (via relay)': ['Hide my IP (via relay)', 'Ocultar mi IP (vía relay)'],
  'Enviar minha atenção (anônimo)': ['Share my attention (anonymous)', 'Enviar mi atención (anónimo)'],
  'Onde seu mouse está sobre a tela vai, sem nome, para o mapa de atenção do apresentador.':
    ["Where your mouse is on the screen goes, without your name, to the presenter's attention map.", 'Dónde está tu ratón sobre la pantalla va, sin nombre, al mapa de atención del presentador.'],
  'Ligar sala de espera': ['Turn on waiting room', 'Activar sala de espera'],
  'Desligar sala de espera': ['Turn off waiting room', 'Desactivar sala de espera'],
  'Sala trancada': ['Room locked', 'Sala cerrada'],
  'Sala destrancada': ['Room unlocked', 'Sala abierta'],
  'Sala de espera ligada': ['Waiting room on', 'Sala de espera activada'],
  'Sala de espera desligada': ['Waiting room off', 'Sala de espera desactivada'],
  'Só o anfitrião transmite': ['Only the host shares', 'Solo el anfitrión transmite'],
  'Tinta liberada': ['Ink enabled', 'Tinta habilitada'],
  'Tinta desativada pelo anfitrião': ['Ink disabled by the host', 'Tinta desactivada por el anfitrión'],
  'Reações liberadas': ['Reactions enabled', 'Reacciones habilitadas'],
  'Reações desativadas': ['Reactions disabled', 'Reacciones desactivadas'],
  'Chat liberado': ['Chat enabled', 'Chat habilitado'],
  // apresentação
  'Qualidade': ['Quality', 'Calidad'],
  'Automático': ['Automatic', 'Automático'],
  'Texto nítido': ['Sharp text', 'Texto nítido'],
  'Movimento': ['Motion', 'Movimiento'],
  'Máxima': ['Maximum', 'Máxima'],
  'Economia': ['Data saver', 'Ahorro'],
  'adaptativo': ['adaptive', 'adaptativo'],
  'Privacidade da transmissão': ['Stream privacy', 'Privacidad de la transmisión'],
  'Pausar (congelar imagem)': ['Pause (freeze image)', 'Pausar (congelar imagen)'],
  'Borrar uma área': ['Blur an area', 'Difuminar un área'],
  'Remover áreas borradas': ['Remove blurred areas', 'Quitar áreas difuminadas'],
  'Borrar áreas exige Chrome ou Edge.': ['Blurring areas requires Chrome or Edge.', 'Difuminar áreas requiere Chrome o Edge.'],
  'Borrar áreas exige Chrome ou Edge': ['Blurring areas requires Chrome or Edge', 'Difuminar áreas requiere Chrome o Edge'],
  'Atenção da plateia': ['Audience attention', 'Atención del público'],
  'Holofote (aproximar área para todos)': ['Spotlight (zoom an area for everyone)', 'Foco (acercar un área para todos)'],
  'Holofote': ['Spotlight', 'Foco'],
  'Mapa de atenção': ['Attention map', 'Mapa de atención'],
  'Mapa de atenção ligado': ['Attention map on', 'Mapa de atención activado'],
  'Mapa de atenção desligado': ['Attention map off', 'Mapa de atención desactivado'],
  '⏸ Pausado — os outros veem a imagem congelada': ['⏸ Paused — others see a frozen image', '⏸ En pausa — los demás ven la imagen congelada'],
  '⏸ Transmissão pausada pelo apresentador': ['⏸ Stream paused by the presenter', '⏸ Transmisión pausada por el presentador'],
  'Transmissão pausada': ['Stream paused', 'Transmisión en pausa'],
  'Transmissão retomada': ['Stream resumed', 'Transmisión reanudada'],
  'Pausar transmissão': ['Pause stream', 'Pausar transmisión'],
  'Retomar transmissão': ['Resume stream', 'Reanudar transmisión'],
  'Área borrada para todos': ['Area blurred for everyone', 'Área difuminada para todos'],
  'Arraste sobre a área que deve sair borrada': ['Drag over the area to blur', 'Arrastra sobre el área a difuminar'],
  'Arraste sobre a área para destacar': ['Drag over the area to highlight', 'Arrastra sobre el área a destacar'],
  'Holofote enviado — tecla O desliga': ['Spotlight sent — press O to turn off', 'Foco enviado — tecla O lo apaga'],
  'Holofote desligado': ['Spotlight off', 'Foco apagado'],
  'O apresentador destacou uma área — 0 volta': ['The presenter highlighted an area — press 0 to reset', 'El presentador destacó un área — 0 vuelve'],
  // mais
  'Sessão': ['Session', 'Sesión'],
  'Marcar momento': ['Mark moment', 'Marcar momento'],
  'Baixar resumo da sessão': ['Download session recap', 'Descargar resumen de la sesión'],
  'Criar enquete': ['Create poll', 'Crear encuesta'],
  'Voltar 30s': ['Back 30s', 'Volver 30s'],
  'Mídia': ['Media', 'Medios'],
  'Gravar (com anotações)': ['Record (with annotations)', 'Grabar (con anotaciones)'],
  'Parar gravação': ['Stop recording', 'Detener grabación'],
  'Capturar imagem': ['Take screenshot', 'Capturar imagen'],
  'Buffer de replay': ['Replay buffer', 'Búfer de replay'],
  'Aparência': ['Appearance', 'Apariencia'],
  'Tema claro': ['Light theme', 'Tema claro'],
  'Tema escuro': ['Dark theme', 'Tema oscuro'],
  'Idioma': ['Language', 'Idioma'],
  'Trocar idioma': ['Change language', 'Cambiar idioma'],
  'Idioma: Português': ['Language: English', 'Idioma: Español'],
  'Instalar como app': ['Install as app', 'Instalar como app'],
  'Use o menu do navegador → Instalar app': ['Use the browser menu → Install app', 'Usa el menú del navegador → Instalar app'],
  'Ferramenta': ['Tool', 'Herramienta'],
  'Caneta': ['Pen', 'Pluma'],
  'Seta': ['Arrow', 'Flecha'],
  'Retângulo': ['Rectangle', 'Rectángulo'],
  'Nota': ['Note', 'Nota'],
  'Passo numerado': ['Numbered step', 'Paso numerado'],
  'Cor da tinta': ['Ink color', 'Color de tinta'],
  'Tinta permanente': ['Permanent ink', 'Tinta permanente'],
  'Limpar tinta de todos': ["Clear everyone's ink", 'Borrar tinta de todos'],
  'ligado': ['on', 'activado'],
  'desligado': ['off', 'desactivado'],
  'Escreva e aperte Enter': ['Type and press Enter', 'Escribe y pulsa Enter'],
  'Replay disponível só enquanto você assiste': ['Replay is only available while watching', 'El replay solo está disponible mientras miras'],
  'Ainda não há trecho gravado': ['Nothing buffered yet', 'Aún no hay nada grabado'],
  'Voltar ao vivo': ['Back to live', 'Volver en vivo'],
  'Resetar zoom': ['Reset zoom', 'Restablecer zoom'],
  // enquete
  'Nova enquete': ['New poll', 'Nueva encuesta'],
  '// enquete': ['// poll', '// encuesta'],
  '// enquete encerrada': ['// poll closed', '// encuesta cerrada'],
  'Encerrar': ['Close voting', 'Cerrar votación'],
  'Fechar': ['Close', 'Cerrar'],
  'voto': ['vote', 'voto'],
  'votos': ['votes', 'votos'],
  'Pergunta': ['Question', 'Pregunta'],
  'Opções (uma por linha)': ['Options (one per line)', 'Opciones (una por línea)'],
  'Publicar enquete': ['Publish poll', 'Publicar encuesta'],
  'Cancelar': ['Cancel', 'Cancelar'],
  'Sim': ['Yes', 'Sí'],
  'Não': ['No', 'No'],
  'Escreva a pergunta e pelo menos 2 opções': ['Write the question and at least 2 options', 'Escribe la pregunta y al menos 2 opciones'],
  'Só o anfitrião ou quem apresenta cria enquetes': ['Only the host or presenter can create polls', 'Solo el anfitrión o quien presenta crea encuestas'],
  // momentos / resumo / arquivos
  'Você': ['You', 'Tú'],
  'marcou um momento': ['marked a moment', 'marcó un momento'],
  'Resumo da sessão': ['Session recap', 'Resumen de la sesión'],
  'Participantes': ['Participants', 'Participantes'],
  'Momentos': ['Moments', 'Momentos'],
  'Sem mensagens.': ['No messages.', 'Sin mensajes.'],
  'Nenhum momento marcado. Use 📌 (tecla N) durante a sessão.': ['No moments marked. Use 📌 (N key) during the session.', 'No hay momentos. Usa 📌 (tecla N) durante la sesión.'],
  'Resumo baixado': ['Recap downloaded', 'Resumen descargado'],
  'Baixar': ['Download', 'Descargar'],
  'Salvar de novo': ['Save again', 'Guardar de nuevo'],
  'Arquivo recebido': ['File received', 'Archivo recibido'],
  'disponível enquanto você estiver na sala': ['available while you stay in the room', 'disponible mientras sigas en la sala'],
  'Arquivo muito grande (máx. 512 MB)': ['File too large (max 512 MB)', 'Archivo demasiado grande (máx. 512 MB)'],
  'levantou a mão': ['raised a hand', 'levantó la mano'],
  // toasts diversos
  'Microfone e câmera desativados pelo anfitrião': ['Mic and camera disabled by the host', 'Micrófono y cámara desactivados por el anfitrión'],
  'Permissão de microfone negada': ['Microphone permission denied', 'Permiso de micrófono denegado'],
  'Permissão de câmera negada': ['Camera permission denied', 'Permiso de cámara denegado'],
  'Pedido enviado ao anfitrião': ['Request sent to the host', 'Solicitud enviada al anfitrión'],
  'O anfitrião precisa liberar sua transmissão': ['The host must allow you to share', 'El anfitrión debe permitir tu transmisión'],
  'O anfitrião liberou sua transmissão — aperte S': ['The host allowed you to share — press S', 'El anfitrión permitió tu transmisión — pulsa S'],
  'O anfitrião revogou sua transmissão': ['The host revoked your sharing', 'El anfitrión revocó tu transmisión'],
  'Você é o anfitrião desta sala': ['You are the host of this room', 'Eres el anfitrión de esta sala'],
  'Você agora é o anfitrião da sala': ['You are now the host', 'Ahora eres el anfitrión'],
  'Você assumiu a transmissão': ['You took over the stream', 'Tomaste la transmisión'],
  'Sala cheia': ['Room is full', 'Sala llena'],
  'Sala trancada pelo anfitrião': ['Room locked by the host', 'Sala cerrada por el anfitrión'],
  'O anfitrião recusou sua entrada': ['The host declined your entry', 'El anfitrión rechazó tu entrada'],
  'Você foi removido da sala': ['You were removed from the room', 'Te quitaron de la sala'],
  'A sala foi encerrada': ['The room was closed', 'La sala fue cerrada'],
  'Desconectado por excesso de mensagens': ['Disconnected for sending too many messages', 'Desconectado por exceso de mensajes'],
  'Não foi possível entrar na sala': ["Couldn't join the room", 'No se pudo entrar a la sala'],
  'Esta sala foi aberta em outra aba': ['This room was opened in another tab', 'Esta sala se abrió en otra pestaña'],
  'Conexão com o servidor perdida — reconectando…': ['Lost connection to server — reconnecting…', 'Conexión perdida — reconectando…'],
  'Seu navegador não suporta compartilhar tela': ["Your browser can't share the screen", 'Tu navegador no puede compartir pantalla'],
  'Falha ao capturar a tela': ['Failed to capture the screen', 'Error al capturar la pantalla'],
  'Fonte trocada': ['Source switched', 'Fuente cambiada'],
  'Captura salva': ['Screenshot saved', 'Captura guardada'],
  'Nada para capturar ainda': ['Nothing to capture yet', 'Nada que capturar aún'],
  'Nada para gravar ainda': ['Nothing to record yet', 'Nada que grabar aún'],
  'Gravação salva': ['Recording saved', 'Grabación guardada'],
  'Gravação não suportada neste navegador': ['Recording not supported in this browser', 'Grabación no soportada en este navegador'],
  'Gravando (inclui anotações) — a sala foi avisada': ['Recording (with annotations) — the room was notified', 'Grabando (con anotaciones) — se avisó a la sala'],
  'Picture-in-picture indisponível': ['Picture-in-picture unavailable', 'Picture-in-picture no disponible'],
  'Tinta e ponteiro desativados pelo anfitrião': ['Ink and pointer disabled by the host', 'Tinta y puntero desactivados por el anfitrión'],
  'Reações desativadas pelo anfitrião': ['Reactions disabled by the host', 'Reacciones desactivadas por el anfitrión'],
  'IP oculto nas próximas conexões': ['IP hidden on next connections', 'IP oculta en las próximas conexiones'],
  'Conexão direta reativada': ['Direct connection re-enabled', 'Conexión directa reactivada'],
  'Abrir chat': ['Open chat', 'Abrir chat'],
  'Ver participantes': ['View participants', 'Ver participantes'],
  'Convidar pessoas (código, link, QR)': ['Invite people (code, link, QR)', 'Invitar personas (código, enlace, QR)'],
  'Copiar link da sala': ['Copy room link', 'Copiar enlace de la sala'],
  'Trocar fonte da transmissão': ['Switch stream source', 'Cambiar fuente de transmisión'],
  'Trocar meu nome': ['Change my name', 'Cambiar mi nombre'],
  'Digite um comando…': ['Type a command…', 'Escribe un comando…'],
  'Nenhum comando': ['No commands', 'Ningún comando'],
  // visual / ui
  'Cor da sala': ['Room color', 'Color de la sala'],
  'Pular': ['Skip', 'Saltar'],
  'Próximo': ['Next', 'Siguiente'],
  'Concluir': ['Done', 'Listo'],
  'Compartilhe sua tela aqui': ['Share your screen here', 'Comparte tu pantalla aquí'],
  'Convide com código, link ou QR': ['Invite with code, link or QR', 'Invita con código, enlace o QR'],
  'Aponte, rabisque e anote na tela': ['Point, draw and annotate on screen', 'Señala, dibuja y anota en la pantalla'],
  'Fale pelo microfone — ou segure Espaço': ['Talk with your mic — or hold Space', 'Habla por el micrófono — o mantén Espacio'],
  'Decida quem entra e o que cada um pode fazer': ['Decide who joins and what each person can do', 'Decide quién entra y qué puede hacer cada uno'],
  'Momentos, enquetes, replay, tema e idioma': ['Moments, polls, replay, theme and language', 'Momentos, encuestas, replay, tema e idioma'],
  'Aperte ? a qualquer momento para ver os atalhos': ['Press ? anytime to see shortcuts', 'Pulsa ? en cualquier momento para ver los atajos'],
  'Sons da interface': ['Interface sounds', 'Sonidos de la interfaz'],
  'Brilho ambiente': ['Ambient glow', 'Brillo ambiental'],
  'Atalhos de teclado': ['Keyboard shortcuts', 'Atajos de teclado'],
  '// atalhos': ['// shortcuts', '// atajos'],
  'Transmissão': ['Streaming', 'Transmisión'],
  'Interação': ['Interaction', 'Interacción'],
  'Voz e vídeo': ['Voice and video', 'Voz y video'],
  'Compartilhar / parar': ['Share / stop', 'Compartir / detener'],
  'Pausar': ['Pause', 'Pausar'],
  'Borrar área': ['Blur area', 'Difuminar área'],
  'Gravar': ['Record', 'Grabar'],
  'Microfone': ['Microphone', 'Micrófono'],
  'Segurar para falar': ['Hold to talk', 'Mantener para hablar'],
  'Câmera': ['Camera', 'Cámara'],
  'Zoom': ['Zoom', 'Zoom'],
  'Paleta de comandos': ['Command palette', 'Paleta de comandos'],
  'Esta lista': ['This list', 'Esta lista'],
  'Espaço': ['Space', 'Espacio'],
  'o que os outros veem': ['what others see', 'lo que ven los demás'],
  '● AO VIVO': ['● LIVE', '● EN VIVO'],
  'receita': ['revenue', 'ingresos'],
  'usuários': ['users', 'usuarios'],
  'retenção': ['retention', 'retención'],
  '+12 assistindo': ['+12 watching', '+12 mirando'],
  'Código da sala': ['Room code', 'Código de la sala'],
  'agora': ['now', 'ahora'],
  // diferenciais
  'Quadro branco': ['Whiteboard', 'Pizarra'],
  'Copiar texto da tela': ['Copy text from screen', 'Copiar texto de la pantalla'],
  'Mini sala flutuante': ['Floating mini room', 'Mini sala flotante'],
  'Peça ao anfitrião para abrir o quadro': ['Ask the host to open the whiteboard', 'Pide al anfitrión que abra la pizarra'],
  'Nada na tela para ler': ['Nothing on screen to read', 'Nada en pantalla para leer'],
  'Arraste sobre o texto que quer copiar': ['Drag over the text you want to copy', 'Arrastra sobre el texto que quieres copiar'],
  'Texto copiado': ['Text copied', 'Texto copiado'],
  '// texto da tela': ['// screen text', '// texto de la pantalla'],
  'Carregando leitor de texto…': ['Loading text reader…', 'Cargando lector de texto…'],
  'Lendo o texto…': ['Reading text…', 'Leyendo el texto…'],
  'Não foi possível ler o texto': ["Couldn't read the text", 'No se pudo leer el texto'],
  'Nenhum texto encontrado nessa área': ['No text found in that area', 'No se encontró texto en esa área'],
  'Lido no seu navegador — nada foi enviado.': ['Read in your browser — nothing was uploaded.', 'Leído en tu navegador — no se envió nada.'],
  'Copiar': ['Copy', 'Copiar'],
  'Mini sala flutuante exige Chrome ou Edge': ['The floating mini room requires Chrome or Edge', 'La mini sala flotante requiere Chrome o Edge'],
  'Ninguém está transmitindo': ['Nobody is sharing', 'Nadie está transmitiendo'],
  'na sala': ['in the room', 'en la sala'],
  'O navegador bloqueou a janela flutuante — clique no botão de novo': ['The browser blocked the floating window — click the button again', 'El navegador bloqueó la ventana flotante — haz clic de nuevo'],
  'Marca d’água com o nome de quem assiste': ["Watermark with each viewer's name", 'Marca de agua con el nombre de quien mira'],
  'Picture-in-picture desativado: a sala usa marca d’água': ['Picture-in-picture disabled: the room uses a watermark', 'Picture-in-picture desactivado: la sala usa marca de agua'],
};

// Frases com partes variáveis (nomes, números).
const RULES = [
  [/^(.+) entrou$/, ['$1 joined', '$1 entró']],
  [/^(.+) saiu$/, ['$1 left', '$1 salió']],
  [/^(.+) começou a transmitir$/, ['$1 started sharing', '$1 empezó a transmitir']],
  [/^(.+) parou de transmitir$/, ['$1 stopped sharing', '$1 dejó de transmitir']],
  [/^(.+) começou a gravar$/, ['$1 started recording', '$1 empezó a grabar']],
  [/^(.+) está gravando$/, ['$1 is recording', '$1 está grabando']],
  [/^(\d+) pessoas gravando$/, ['$1 people recording', '$1 personas grabando']],
  [/^(.+) está digitando…$/, ['$1 is typing…', '$1 está escribiendo…']],
  [/^(\d+) pessoas digitando…$/, ['$1 people typing…', '$1 personas escribiendo…']],
  [/^(.+) limpou a tinta$/, ['$1 cleared the ink', '$1 borró la tinta']],
  [/^Conectando à tela de (.+)…$/, ["Connecting to $1's screen…", 'Conectando a la pantalla de $1…']],
  [/^\/\/ (\d+) pessoas na sala$/, ['// $1 people in the room', '// $1 personas en la sala']],
  [/^(\d+) pessoas$/, ['$1 people', '$1 personas']],
  [/^1 pessoa$/, ['1 person', '1 persona']],
  [/^(\d+) assistindo · (.+)$/, ['$1 watching · $2', '$1 mirando · $2']],
  [/^Qualidade: (.+)$/, ['Quality: $1', 'Calidad: $1']],
  [/^Código (.+) copiado$/, ['Code $1 copied', 'Código $1 copiado']],
  [/^Remover (.+) da sala\?$/, ['Remove $1 from the room?', '¿Quitar a $1 de la sala?']],
  [/^Proteções ativas: (.+)\. Só o anfitrião muda isso\.$/, ['Active protections: $1. Only the host can change this.', 'Protecciones activas: $1. Solo el anfitrión lo cambia.']],
  [/^Sem restrições ativas\. Só o anfitrião muda isso\.$/, ['No restrictions. Only the host can change this.', 'Sin restricciones. Solo el anfitrión lo cambia.']],
  [/^Sala ativa · (.+)$/, ['Active room · $1', 'Sala activa · $1']],
  [/^Ao vivo · (.+)$/, ['Live · $1', 'En vivo · $1']],
  [/^Idioma: (.+)$/, ['Language: $1', 'Idioma: $1']],
  [/^(.+) abriu o quadro branco$/, ['$1 opened the whiteboard', '$1 abrió la pizarra']],
  [/^(.+) fechou o quadro branco$/, ['$1 closed the whiteboard', '$1 cerró la pizarra']],
  [/^✋ (.+) levantou a mão$/, ['✋ $1 raised a hand', '✋ $1 levantó la mano']],
  [/^📌 (.+) marcou um momento$/, ['📌 $1 marked a moment', '📌 $1 marcó un momento']],
  [/^Aceitar todos \((\d+)\)$/, ['Accept all ($1)', 'Aceptar a todos ($1)']],
  [/^Não foi possível conectar com (.+) \(rede restrita — configure um TURN\)$/, ["Couldn't connect to $1 (restricted network — set up TURN)", 'No se pudo conectar con $1 (red restringida — configura TURN)']],
];

const idx = () => (lang === 'en' ? 0 : 1);

export function t(s) {
  if (lang === 'pt' || typeof s !== 'string' || !s) return s;
  const hit = T[s];
  if (hit) return hit[idx()];
  const trimmed = s.trim();
  if (trimmed !== s && T[trimmed]) return s.replace(trimmed, T[trimmed][idx()]);
  for (const [re, out] of RULES) if (re.test(trimmed)) return s.replace(trimmed, trimmed.replace(re, out[idx()]));
  return s;
}

export const getLang = () => lang;

// ---------------- tradução automática do DOM ----------------
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip'];
const origText = new WeakMap();
const origAttr = new WeakMap();
const skip = (n) => !!n.parentElement?.closest('[translate="no"], .chat-list .text, script, style, textarea');

function translateNode(node) {
  if (node.nodeType === 3) {
    if (skip(node) || !node.nodeValue.trim()) return;
    if (!origText.has(node) || (lang !== 'pt' && node.nodeValue !== node._gTr)) origText.set(node, node.nodeValue);
    const src = origText.get(node);
    const out = lang === 'pt' ? src : t(src);
    if (node.nodeValue !== out) node.nodeValue = out;
    node._gTr = out;
    return;
  }
  if (node.nodeType !== 1) return;
  if (node.closest('[translate="no"]')) return;
  for (const a of ATTRS) {
    if (!node.hasAttribute(a)) continue;
    let m = origAttr.get(node);
    if (!m) { m = {}; origAttr.set(node, m); }
    const cur = node.getAttribute(a);
    if (!(a in m) || (cur !== m['_' + a])) m[a] = cur;
    const out = lang === 'pt' ? m[a] : t(m[a]);
    m['_' + a] = out;
    if (cur !== out) node.setAttribute(a, out);
  }
  for (const c of node.childNodes) translateNode(c);
}

let observer = null;
let busy = false;
export function startI18n() {
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : lang;
  translateNode(document.body);
  observer = new MutationObserver((muts) => {
    if (busy) return;
    busy = true;
    try {
      for (const m of muts) {
        if (m.type === 'characterData') translateNode(m.target);
        else if (m.type === 'attributes') translateNode(m.target);
        else m.addedNodes.forEach(translateNode);
      }
    } finally { busy = false; }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

export function setLang(l) {
  if (!LANGS.includes(l)) return;
  lang = l;
  localStorage.setItem('gshare:lang', l);
  document.documentElement.lang = l === 'pt' ? 'pt-BR' : l;
  busy = true;
  try { translateNode(document.body); } finally { busy = false; }
}
