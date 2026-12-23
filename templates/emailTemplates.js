const { layout, paragraph, strong, button, details, fallbackLink } = require('./layout');

// Cada modelo devolve { subject, html, text }. O texto puro é a mesma mensagem, para leitores
// sem HTML (e porque mensagem só em HTML pesa contra nos filtros de spam).
// Assunto não aceita quebra de linha: evita injeção de cabeçalho por nome de empresa ou cliente.
const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const lines = list => list.filter(item => item !== null && item !== undefined && item !== false).join('\n');

const templates = {
  inviteUser({ name, company, link }) {
    const subject = oneLine(`Convite para entrar na ${company}`);
    return {
      subject,
      html: layout({
        title: `Você foi convidado para a equipe da ${company}`,
        preheader: 'O convite vale por 7 dias.',
        body: paragraph(`Olá, ${strong(name)}!`)
          + paragraph(`A ${strong(company)} usa o AgendasPRO para organizar a agenda e quer você na equipe. Aceite o convite para começar.`)
          + button({ label: 'Aceitar convite', url: link })
          + paragraph('O convite vale por 7 dias e só pode ser usado uma vez.')
          + fallbackLink(link),
        footer: 'Se você não conhece esta empresa, ignore este e-mail. Nada acontece sem o seu aceite.',
      }),
      text: lines([`Olá, ${name}!`, '', `A ${company} convidou você para a equipe no AgendasPRO.`, '', `Aceite o convite: ${link}`, '',
        'O convite vale por 7 dias e só pode ser usado uma vez.', 'Se você não conhece esta empresa, ignore este e-mail.']),
    };
  },

  resetPassword({ name, email, link, minutes }) {
    return {
      subject: 'Redefina sua senha do AgendasPRO',
      html: layout({
        title: 'Redefina sua senha',
        preheader: `O link vale por ${minutes} minutos.`,
        body: paragraph(`Olá, ${strong(name)}!`)
          + paragraph(`Recebemos um pedido para trocar a senha da conta ${strong(email)}.`)
          + button({ label: 'Criar nova senha', url: link })
          + paragraph(`O link vale por ${strong(`${minutes} minutos`)} e só pode ser usado uma vez.`)
          + fallbackLink(link),
        footer: 'Se não foi você que pediu, ignore este e-mail. Sua senha continua a mesma.',
      }),
      text: lines([`Olá, ${name}!`, '', `Recebemos um pedido para trocar a senha da conta ${email}.`, '', `Crie uma nova senha: ${link}`, '',
        `O link vale por ${minutes} minutos e só pode ser usado uma vez.`, 'Se não foi você que pediu, ignore este e-mail. Sua senha continua a mesma.']),
    };
  },

  bookingConfirmation({ name, company, day, time, link, rescheduled = false }) {
    const title = rescheduled ? 'Seu agendamento foi remarcado' : 'Seu agendamento está confirmado';
    return {
      subject: oneLine(`${rescheduled ? 'Agendamento remarcado' : 'Agendamento confirmado'}: ${company}, ${day} às ${time}`),
      html: layout({
        title,
        preheader: `${company}, ${day} às ${time}.`,
        body: paragraph(`Olá, ${strong(name)}!`)
          + paragraph(rescheduled ? 'O novo horário já está reservado para você.' : 'O horário já está reservado para você.')
          + details([['Onde', company], ['Dia', day], ['Horário', time]])
          + (link ? button({ label: 'Ver, remarcar ou cancelar', url: link }) + fallbackLink(link) : ''),
        footer: `Você recebeu este e-mail porque agendou um horário na ${company} pelo AgendasPRO.`,
      }),
      text: lines([`Olá, ${name}!`, '', `${title}.`, '', `Onde: ${company}`, `Dia: ${day}`, `Horário: ${time}`, link && '', link && `Para ver, remarcar ou cancelar: ${link}`]),
    };
  },

  newLead(lead) {
    const rows = [['Nome', lead.name], ['WhatsApp', lead.whatsapp], ['E-mail', lead.email], ['Segmento', lead.segment], ['Origem', lead.source], ['Mensagem', lead.message]];
    return {
      subject: oneLine(`Novo lead: ${lead.segment}`),
      html: layout({
        title: 'Novo lead no site',
        preheader: oneLine(`${lead.name}, ${lead.segment}.`),
        body: details(rows),
        footer: 'Aviso interno do AgendasPRO.',
      }),
      text: lines(['Novo lead no site AgendasPRO', ...rows.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`)]),
    };
  },
};

module.exports = templates;
