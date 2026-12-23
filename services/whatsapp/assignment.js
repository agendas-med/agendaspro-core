const companiesService = require('../companiesService');

// Regra de responsável: conversa com outro atendente só pode ser mexida por admin da empresa.
// Conversa sem responsável ou com o próprio usuário: liberada. Quem chama lança o 409 conversation_assigned.
async function canActOn(conversation, userId, companyId) {
  const owner = conversation.assigned_user_id;
  if (!owner || Number(owner) === Number(userId)) return true;
  return companiesService.checkCompanyPermission(userId, companyId).then(() => true, () => false);
}

module.exports = { canActOn };
