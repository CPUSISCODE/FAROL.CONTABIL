# Farol Contábil — LC XML (CPUSIS)

Portal dos escritórios de contabilidade e automação de envio dos XML fiscais dos clientes LC Sistemas.

**Portal:** https://cpusiscode.github.io/farol.contabil/
(o endereço antigo do Google `…/exec` continua funcionando)

## Como funciona

| Pasta / arquivo | O que é |
|---|---|
| `index.html` | Portal (o mesmo `receptor/Portal.html`), servido pelo GitHub Pages: abre na hora e conversa com o receptor |
| `receptor/Carregador.gs` | **Único código que fica no Apps Script.** Não muda: baixa o receptor daqui e executa |
| `receptor/Codigo.gs` | Receptor de verdade (envios dos agentes + API do portal) |
| `receptor/appsscript.json` | Manifesto do Apps Script (permissões e App da Web) |
| `agente/lcxml.ps1` | Agente instalado nos servidores dos clientes (lê o MySQL do LC **só para leitura**) |
| `agente/lcxml_piloto.ps1` | Versão do agente em teste: só as máquinas listadas em `agentePiloto.maquinas` do `versao.json` recebem |
| `versao.json` | Versões publicadas. **Mudar este arquivo = liberar a atualização** |

## Atualização automática

A cada 15 minutos o receptor (Apps Script) lê `versao.json` deste repositório. Se houver versão nova:

1. **receptor** — o carregador baixa `receptor/Codigo.gs`, testa, guarda cópia no Drive (`_PORTAL_DADOS/receptor`) e passa a usar na hora (mesma URL `/exec`, sem nova implantação). Se o GitHub cair, roda a última cópia boa do Drive;
2. **portal** — troca `_PORTAL_DADOS/portal/Portal.html` no Drive (o GitHub Pages já se atualiza sozinho);
3. **agente** — troca `_PORTAL_DADOS/agente/lcxml.ps1` no Drive; cada agente baixa na próxima execução.

Tudo fica registrado na aba **Atualizações** da planilha "LC XML - Painel de envios".

## Segurança

- Nenhuma senha fica neste repositório. As senhas do receptor (`SENHA`, `SENHA_BACKUP`) ficam nas
  *Propriedades do script* do Apps Script.
- O portal só mostra dados depois do login de cada escritório; cada login só vê as próprias contabilidades.
- Os instaladores (.exe) **não** ficam aqui, porque levam a senha de conexão.

## Acessos, perfis e permissões (desde 25/11/2026)

Os logins ficam **no banco** (tabela `usuarios`) e são administrados no portal, menu **Acessos**.
A aba Usuários da planilha não vale mais (`portal_config.usuarios_no_banco`); o login antigo pelo Apps Script foi desligado.

| Perfil | Vê | Pode |
|---|---|---|
| Administrador | tudo | criar qualquer login, configurações, servidores |
| Equipe CPUSIS | todas as contabilidades | operar BPO, servidores, regimes |
| Gestor da contabilidade | as contabilidades dele | criar logins de contador e de cliente das contabilidades dele |
| Contador | as contabilidades marcadas | os módulos marcados |
| Cliente | só a própria empresa | resumo, XML, conferência, análise de produtos, calculadora, financeiro (BPO) |

Cada login pode ter módulos a menos do que o perfil permite. A API (`supabase/functions/farol/main.ts`)
confere perfil, módulo e empresa a cada pedido; o receptor e a função `rtc` também conferem a empresa do cliente.

Segurança: senhas em PBKDF2-SHA256 (150 mil rodadas, migração automática das antigas no primeiro login);
bloqueio por login (8 erros/15 min) e por IP (60 erros/15 min), contado antes de conferir a senha; sessão com 4 h de inatividade e 12 h no máximo,
derrubada ao trocar senha/perfil; saída automática da tela após 1 h parada; troca de senha obrigatória quando marcada;
registro de acessos com IP; CSP no portal publicado (`ferramentas/publicar_portal.py` gera o `index.html`).

## Tela inicial com 3 módulos (portal 1.45 · 02/12/2026)

- Depois do login, todo usuário cai na tela **Para onde você quer ir?** com três bolhas: **Fiscal**, **RH** e **BPO Financeiro**. O botão **Início** do menu volta para ela.
- **Fiscal** abre o que o portal já tinha (Central para a CPUSIS; painel, clientes ou "Minha empresa" para os outros perfis).
- **BPO Financeiro** e **RH** (portal 1.48): só a equipe CPUSIS entra (`podeBPO()`, `podeRH()`); os demais veem a tela **Em breve**.
- Na tela das bolhas e no aviso **Em breve** o cabeçalho não mostra o menu (só nome, Minha senha, Ajuda e Sair); o menu volta ao entrar em Fiscal ou BPO Financeiro (portal 1.46).
- **RH** ainda está em construção: por enquanto todos veem a tela **Em breve** (`podeRH()` em `Portal.html`).

## RH — colaboradores, escalas e ponto eletrônico (desde 03/12/2026, portal 1.48)

Liberado **só para a equipe CPUSIS** (perfis admin e cpusis); os demais veem a tela **Em breve**. O BPO Financeiro também ficou só para a CPUSIS.

- **Etapa 1 (no ar):** ativar o RH por cliente, dados do empregador (razão, CNPJ, CEI/CAEPF/CNO, geocerca, rosto/PIN), **escalas** e **colaboradores**
  (login do app de ponto = CPF; senha inicial gerada e mostrada uma vez; desligamento apaga o modelo do rosto).
- **Dados do empregador automáticos (portal 1.49):** o CNPJ vem do resumo mais recente dos XML do cliente (`dados.cnpj`) e a razão social e o endereço vêm da consulta pública do CNPJ (BrasilAPI), ao ativar e ao abrir uma empresa sem esses dados. Matriz e filiais com CNPJs diferentes viram empregadores separados ("CLIENTE / PASTA"). Botão "Buscar dados" na aba Dados da empresa.
- **Escalas e a EC 141/2026:** a função `validarEscala` (`supabase/functions/farol/rh.ts`) confere as escalas pela regra da 5x2 desde já
  (vale a partir de 16/12/2026): 2 folgas por semana, até 42 h semanais (40 h a partir de 16/12/2027), intervalo de 1 h acima de 6 h e de 15 min de 4 a 6 h (art. 71 CLT),
  11 h entre jornadas (art. 66), no máximo 10 h no dia, aviso acima de 8 h (exige acordo de compensação) e domingo no comércio (Lei 10.101/2000, art. 6º).
  6x1, 12x36 e outras distribuições só como **regime especial** com base legal (acordo/convenção). Divisores do salário-hora: 220 / 210 / 200.
- **Rodízio de semanas (portal 1.50):** escala semanal pode ter de 2 a 8 semanas (A, B, C…) em `ciclo.semanas`, com a semana A começando na segunda-feira `ciclo.data_base`; a conferência vale para cada semana, o descanso de 11 h passa de uma semana para a outra e a regra dos domingos do comércio olha 3 semanas seguidas. Colaborador cadastrado sem CPF ("PENDENTE-xx") ganha login e senha ao completar o CPF.
- **Folgas da semana (portal 1.51):** `apurarFolgasSemana` (rh.ts) conta, de segunda a domingo, as folgas devidas (as da escala; mínimo 2 desde 16/12/2026) e as gozadas:
  dia sem batida que é folga da escala, dia de **folga coletiva** da empresa (empresa fechada) ou folga compensatória aprovada (`rh_ajustes` tipo `folga`). Quem bate ponto em dia de folga
  fica com a folga pendente até folgar outro dia na mesma semana (uma folga coletiva naquela semana já cobre). Falta em dia de trabalho não vira folga.
  Semana encerrada com folga faltando = "não concedida" (compensar ou pagar em dobro: Lei 605/1949, art. 9º; Súmula 146 do TST). Aba **Folgas da semana** e aba **Feriados e folgas coletivas**
  (`rh_feriados.tipo`: `feriado` ou `folga_coletiva`; feriado nacional não pode virar folga coletiva, porque feriado não conta como folga da semana).
- **Mês inteiro (portal 1.52):** `portalRhMes` devolve, para cada colaborador e cada dia do mês (semanas inteiras de segunda a domingo), o previsto pela escala (horário) e a situação apurada.
  Aba **Escalas** = grade do mês (colaborador × dia, cor do turno, F folga, C folga coletiva; clique no nome edita a escala; as escalas cadastradas e a conferência da lei ficam em "Escalas cadastradas").
  Aba **Folgas do mês** = calendário: em cada dia quem trabalha e quem folga; clicar no dia permite **dar folga coletiva a todos** (empresa fechada) ou removê-la; embaixo, as folgas pendentes do mês.
  Antes da data de **início do ponto eletrônico** (`rh_empresas.config.inicio_ponto`, em Dados da empresa) o mês é só projeção da escala: nenhum dia vira falta.
- **Cadastro do colaborador (portal 1.53):** nome e sobrenome separados; cargo escolhido na **CBO 2002** (tabela `rh_cbo`, 2.725 ocupações oficiais do MTE, busca por código ou por palavras do nome; dados em `supabase/dados/cbo2002-ocupacao.csv`);
  **registro em carteira** (`admissao`) e **início do ponto no sistema** (`inicio_ponto`, por colaborador; antes dele o mês é projeção da escala);
  **acesso ao app de ponto** (`acesso_ponto`): com acesso, login = CPF e senha inicial gerada (5 letras + 1 especial + 2 números) para enviar pelo WhatsApp; sem acesso, login e senha são apagados.
  A senha que o colaborador cria no primeiro acesso segue `senhaValida`: pelo menos 6 caracteres, com letra, número e um caractere especial.
- **Banco** (`20261203_0015_rh.sql`): `rh_empresas`, `rh_escalas`, `rh_colaboradores`, `rh_biometria` (só o vetor do rosto), `rh_marcacoes`
  (imutáveis por gatilho; NSR por empresa em `rh_nsr`; hash encadeado), `rh_ajustes` (tratamento de ponto), `rh_feriados` (nacionais 2026–2027), `rh_fechamentos`.
- **Farol Ponto — app do colaborador (`ponto/`, versão 1.0, portal 1.54):** página instalável (PWA) em https://cpusiscode.github.io/FAROL.CONTABIL/ponto/ —
  no celular, "Adicionar à tela inicial"; não precisa de loja. Login = CPF + senha do WhatsApp; no primeiro acesso: troca de senha, termo da biometria (LGPD)
  e cadastro do rosto (3 capturas) ou, para quem recusar, PIN de 4 a 6 números. Bater ponto: câmera com **prova de vida** (virar o rosto para os dois lados e olhar de frente),
  GPS conferido com a geocerca da empresa, origem app/tablet/pc; devolve o **comprovante** (NSR, empregador, CNPJ, trabalhador, data e hora, código de verificação).
  Reconhecimento facial no aparelho com `@vladmandic/face-api` 1.7.15 (MIT, em `ponto/vendor/`, modelos guardados no aparelho pelo `sw.js`); o servidor recebe só o vetor de 128 números
  e compara com o cadastrado (distância ≤ 0,5). API: `acao: 'ponto'` (`supabase/functions/farol/ponto.ts`), sessão própria em `rh_sessoes` (token guardado só como SHA-256, 30 dias).
- **Pendências e justificativas:** todo dia com menos batidas que a escala (ex.: 3 de 4) fica **incompleto** e dia de trabalho sem batida fica **ausente** (`apurarDiaPonto`, em `rh.ts`).
  Pendência **não trava o fechamento da folha**, mas aparece para o colaborador (aba Pendências do app, últimos 45 dias) e para o RH até ser justificada e decidida.
  O colaborador pede pelo app: **batida esquecida** (horário de cada batida que faltou), **atestado médico** (período de até 30 dias + foto ou PDF obrigatório, a foto é reduzida no celular),
  **falta justificada** (documento opcional) e **desconsiderar batida errada**. Pedido até 90 dias depois.
- **Decisão do gestor (portal, aba Batidas e ajustes):** lista de solicitações (aguardando / todas) com anexo, Aceitar / Recusar (recusa exige motivo, que o colaborador vê),
  histórico de cada protocolo, grade do mês colaborador × dia com a situação apurada, e **Lançar ajuste (RH)** para documento entregue em papel (já entra aceito, com o login de quem lançou).
- **Prova para a Justiça do Trabalho** (`20261203_0018_rh_ponto.sql`): cada solicitação ganha protocolo `AJ<ano>-<000000>`; `rh_ajustes` não pode ser apagada e só muda uma vez
  (pendente → aceita, recusada ou cancelada, só os campos da decisão); `rh_ajustes_log` é só de inclusão (pedido com tipo, datas, motivo, nome e SHA-256 do anexo, IP; decisão com quem, quando e observação);
  anexos no armazenamento privado `rh-anexos` (abertos pelo RH por link temporário de 5 minutos); batidas originais nunca mudam (correção = ajuste aceito).
  Marcações por `rh_registrar_marcacao`: NSR sequencial por empresa e hash encadeado `sha256(anterior|nsr|empresa|colaborador|hora UTC)`.
- **Jornada flexível, hora extra e banco de horas (portal 1.55, app 1.1, `horas.ts`, `20261203_0019_rh_horas_fechamento.sql`):** o dia é apurado pelas horas
  cumpridas (soma dos pares de batidas) contra as horas previstas na escala, sem olhar o horário exato de entrada e saída; tolerância de até 10 minutos no dia (CLT, art. 58, § 1º).
  Alertas: intervalo menor que o da escala (ou só o mínimo legal, conforme a configuração), intervalo menor que 1 hora (gera "intervalo suprimido", art. 71, § 4º), intervalo acima de 2 horas,
  jornada acima de 10 horas, extra acima do limite do dia (art. 59) e descanso entre jornadas menor que 11 horas (art. 66). Trabalho em folga: troca de folga se a semana teve as folgas devidas
  (inclusive "troca de folga / folga compensatória" pedida pelo colaborador e aceita); senão, folga não concedida = 100%. Feriado trabalhado = 100%.
  Aba **Horas extras e banco** (`rh_empresas.config.horas`): regime da empresa (hora extra ou banco de horas), tolerância, intervalo exigido, percentuais (mínimo 50% e 100%),
  banco com acordo individual (até 6 meses), coletivo (até 12) ou mensal, primeiro mês, duração, limite de saldo, saldo negativo no fim (descontar ou perdoar) e trabalho em descanso (pagar ou ir para o banco).
  Cada colaborador pode ter regime próprio (`rh_colaboradores.regime_horas`).
- **Fechamento do mês (aba Fechamento do mês):** prévia com pendências (e como cada uma entra: dia sem batida = falta; batida faltando = só as horas com par), alertas, resumo por colaborador
  e lançamentos para a folha. Com pendências, o sistema pergunta e só fecha com a confirmação. Fechado, o mês fica travado (`rh_fechamentos.dados` + SHA-256) e o PDF de **lançamentos** sai na hora
  (jsPDF 2.5.2 + autotable 3.8.4 do jsDelivr, com SRI). Ajuste aceito depois do fechamento aparece como **retroativo** no mês seguinte. Reabrir: só administrador, com motivo, no histórico.
  A integração com o sistema de folha de cada contabilidade (arquivo de importação) fica para depois.
- **Banco de horas (aba Banco de horas e no app):** extrato imutável `rh_banco_horas` (crédito, débito, pagamento, desconto, perdão, ajuste manual, estorno). O fechamento grava o movimento do mês;
  no último mês do período (ou na rescisão) o saldo positivo é pago como hora extra e o negativo descontado ou perdoado; acima do limite, paga no próprio mês. O colaborador vê no app o saldo,
  as horas a mais e a menos do mês e as horas de cada dia em **Meu mês**.
- **RH com a identidade do fiscal (portal 1.72, app 1.2):** a página da empresa usa os mesmos componentes do cliente no fiscal: título e subtítulo no `.cab`, cartões `.kpi2`
  (colaboradores, solicitações, escalas, horas a mais), menu lateral `.lado` com grupos que abrem ao clicar e o item aberto com a marca dourada (no celular vira botão), estado próprio
  do RH (`RH.grupo`, `#ladoRh`, `#ladoBtRh`), sem tocar no código do fiscal. O carregamento com o farol (`#clOver`) já vale para o RH porque o RH usa `carregando()`.
  O app Farol Ponto passou para as cores da Cem Por Um Sistemas (barra marinho com linha dourada, botões no azul da logo), ícone do farol e carregamento com a lanterna e os raios
  (`ponto/img/`, copiados do carregamento do portal).
- **Menu da empresa no RH (portal 1.60–1.61):** vertical, à esquerda, começando logo abaixo da contabilidade e do CNPJ (a regra de jornada e a observação ficam na coluna da direita), em três grupos (Cadastro, Calendário, Ponto do mês), com ícones e contadores; no celular vira uma faixa no topo.
- **Alertas e decisão em lote (portal 1.59):** cada empresa do RH pode ter um **operador responsável** (Dados da empresa; vazio = todos os operadores da CPUSIS).
  A tela inicial não mostra nada: ao entrar no RH aparece a observação com as solicitações aguardando decisão (as das empresas do operador primeiro), com atalho para cada empresa
  (atualiza a cada 2 minutos); cada empresa da lista, a página da empresa e a aba Batidas e ajustes também mostram a contagem. Na aba Batidas e ajustes dá para **selecionar todas** (ou algumas)
  e aceitar ou recusar de uma vez (`portalRhDecidirVarios`): cada uma é decidida e registrada no histórico como se fosse sozinha; recusa em lote exige motivo, que vai para todas.
- **Próximas etapas:** assinatura PAdES do comprovante, painel do dia, AFD e AEJ (CAdES), arquivo de importação para o sistema de folha de cada contabilidade, modo quiosque (um tablet para todos).
  O ponto só vale como oficial depois do registro do programa no INPI (o comprovante mostra "INPI: em registro").

## Pendências concluídas à mão e clientes sem informação do mês (26/11/2026)

- Dentro do cliente, o quadro **Pendências do mês** lista contingência, rejeitada, em digitação, sem XML e numeração pulada. A CPUSIS e a contabilidade (cliente não) podem marcar uma, várias ou todas como **concluídas**, com observação. Fica gravado em `pendencias_baixa` (quem, quando) e no registro de acessos, e dá para reabrir.
- Ao marcar, o indicador do mês é recalculado na hora, e o semáforo, o painel e a reunião deixam de contar aquela pendência. Se a mesma pendência voltar numa sincronização, ela continua concluída (`aplicarBaixas` no `sync`).
- A Central tem o quadro **Sem informações de <mês atual>**: clientes sem nenhuma nota do mês no portal, com o motivo (manual, nunca se comunicou, parado há X dias, enviando sem notas). Esses clientes também ficam em atenção no semáforo a partir do dia 3.

## Robô do Avante: atualização automática e situação na Central (29/11/2026)

- O processador que roda dentro do robô (C:\FarolRobo\processador\lcxml.ps1, agente 2.7+) confere `versao.json` → `robo` no GitHub a cada rodada de manuais (04:30 e 12:30). Se houver versão nova, baixa `robo-avante/robo.js` e `rodar.ps1`, confere a versão e a sintaxe (node --check / parser do PowerShell) e só então troca, guardando a anterior em `.anterior`. Não mexe em config.json, segredo.bin nem estado.json, e não troca nada com o robô rodando.
- Para publicar uma versão nova do robô: alterar `VERSAO` em robo.js e `robo` em versao.json.
- **Desconsiderar cliente no robô** (robô 1.2.0+): na tela do cliente, a equipe CPUSIS usa o botão "🤖 Robô do Avante" para o robô pular aquele cliente (tabela `robo_ignorados`). O robô consulta a lista no início de cada rodada (`acao: 'robo'`, com a senha do receptor); se o portal não responder, segue com todos. O cliente continua normal no resto do portal.
- A Central (só CPUSIS) mostra o card **Robô do Avante**, com a última rodada, quantos clientes, erros e alertas de "2 fatores" e de robô parado há mais de 30 h (`portalRoboStatus`).

## Cofre CPUSIS (desde 25/11/2026)

Aba **Cofre**, só para perfis Administrador e Equipe CPUSIS (contador, gestor e cliente não veem nem pela API).

- **Última NF-e e NFC-e por série**: automático, vem dos XMLs que o agente já lê (agente 2.4+, campo `ultimosNumeros` do resumo).
- **CSC** (id + código) e **certificado A1** (arquivo .pfx + senha): a equipe cadastra no portal.
- Segredos criptografados com AES-256-GCM na função `farol` (`cofre.ts`); a chave vem do segredo `COFRE_CHAVE`, que fica só no Supabase e nunca no banco nem no GitHub. **Se a chave for trocada ou perdida, o que já foi guardado não abre mais.**
- Ao salvar, o .pfx é aberto com a senha: se a senha estiver errada, nada é gravado. Validade e titular são lidos do certificado, e a Central avisa quando um certificado está vencido ou vence em até 30 dias.
- **Renovação de certificados** (aba do Cofre): a validade é lida sozinha do certificado que assinou a última nota de cada cliente (agente 2.5+, campo `certificadoXml` do resumo; vale para A1 e A3, sem senha). Os avisos começam 60 dias antes e voltam aos 30, 15 e 7 dias; na última semana, de 2 em 2 dias; vencido, de 3 em 3 dias. Cada cliente tem contato, situação (avisado, em negociação, agendado, renovou com a CPUSIS, com outra, não renova) e histórico. O botão WhatsApp abre a conversa com o texto pronto (configurável) e registra o aviso. A Central mostra quantos avisar hoje.
- Revelar o CSC ou a senha e baixar o .pfx ficam no registro de acessos (`cofre-revelar`, `cofre-baixar`). Limite: 40 por hora por usuário.

## Funções do Supabase

`farol` e `rtc` são publicadas com um `index.ts` de uma linha que importa o `main.ts` deste repositório
**de um commit fixo**: mudar o código aqui não muda nada em produção até publicar o `index.ts` com o commit novo.

## Calculadoras (GUIA-SN e GUIA-LP)

`calc/sn.html` e `calc/lp.html` são montados por `ferramentas/montar_calc.py` a partir dos repositórios
GUIA-SN e GUIA-LP (as regras fiscais não são mexidas): o login vira o do portal, a base de NCM vem do banco do
Farol (`ncm_base`), o XML pode vir das notas do cliente e a impressão sai com a logo da CPUSIS.
`calc/motor.js` traz as mesmas regras para a **Análise fiscal dos produtos** do portal.
Para atualizar depois de mudar um guia: `python3 ferramentas/montar_calc.py <GUIA-SN> <GUIA-LP> <commit-sn> <commit-lp>`.

## Atualização automática das regras da Receita (IBS/CBS · cClassTrib)

- **05:17 (Acre), todo dia** — o robô `.github/workflows/receita.yml` baixa o código-fonte oficial da Calculadora de Tributos
  (github.com/ReceitaFederal/calculadora-rtc-regime-regular), remonta `calc/rtc_oficial.js`, as calculadoras e o `calc/motor.js`
  e compara com a versão anterior. Se a Receita mudou algo, grava a novidade em `dados/rtc_novidades.json`.
  `dados/receita_verificacao.json` mostra a última conferência.
- **06:40 (Acre)** — o agendamento `rtc-novidades` do banco lê as novidades, cruza os NCMs alterados com o que cada cliente
  vendeu no último mês (`rtc_impacto`) e renova a tabela da Receita do mês.
- **No portal** — aviso no topo para contadores (quantos clientes afetados, com link para a análise de cada um) e para clientes
  (quais produtos dele mudaram). Fica também em Calculadoras → "Atualizações da Receita".
