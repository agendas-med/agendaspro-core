const Joi = require('joi');
const errors = require('../utils/errors'); // Importe o arquivo de erros

// Imagem do cliente: vazio/null, URL http(s) (coluna customers.image é varchar(255)) ou data URI
// PNG/JPEG/WebP em base64 de até 5 MB decodificados. O nome do cliente nunca entra no caminho do arquivo.
const CUSTOMER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const DATA_URI_IMAGE = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const validCustomerImage = (value, helpers) => {
    // Imagem já salva volta como URL da API (relativa quando PUBLIC_API_URL não está definida).
    if (/^(https?:\/\/|\/files\/s3\/)\S+$/i.test(value)) {
        return value.length <= 255 ? value : helpers.message('A URL da imagem deve ter até 255 caracteres.');
    }
    const match = DATA_URI_IMAGE.exec(value);
    if (!match || match[2].length % 4 !== 0) {
        return helpers.message('Imagem inválida: envie uma URL http(s) ou uma imagem PNG, JPEG ou WebP em base64.');
    }
    const padding = match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0;
    const decodedBytes = (match[2].length / 4) * 3 - padding;
    return decodedBytes <= CUSTOMER_IMAGE_MAX_BYTES ? value : helpers.message('Imagem acima de 5 MB.');
};

let schema = {
    createCustomer: Joi.object({
        id: Joi.number().integer().messages({
            'number.base': errors.integer.base(),
            'number.integer': errors.integer.integer()
        }),
        name: Joi.string().min(3).max(255).required().messages({
            'string.base': errors.string.base(),
            'string.min': errors.string.min(3),
            'string.max': errors.string.max(255),
            'any.required': errors.string.empty()
        }),
        // Opcional: quem agenda pela página pública pode não ter CPF. Vazio é gravado como NULL.
        cpf: Joi.string().pattern(/^\d{11}$/).empty(Joi.valid('', null)).default(null).messages({
            'string.base': errors.string.base(),
            'string.pattern.base': 'O CPF deve conter exatamente 11 dígitos numéricos.',
        }),
        email: Joi.string().email({ tlds: { allow: false } }).allow('', null).optional(),
        birthday: Joi.string().min(10).max(19).allow('', null).optional().messages({
            'string.empty': errors.string.empty(),
            'string.min': errors.string.min(10),
            'string.max': errors.string.max(19),
            'any.required': errors.string.empty()
        }),
        last_appointment: Joi.string().min(10).max(19).allow("").messages({
            'string.empty': errors.string.empty(),
            'string.min': errors.string.min(10),
            'string.max': errors.string.max(19)
        }),
        next_appointment: Joi.string().min(10).max(24).allow("").messages({
            'string.empty': errors.string.empty(),
            'string.min': errors.string.min(10),
            'string.max': errors.string.max(19)
        }),
        tel: Joi.string().min(10).max(11).messages({
            'string.base': errors.string.base(),
            'string.min': errors.string.min(10),
            'string.max': errors.string.max(11)
        }),
        image: Joi.string().allow('', null).custom(validCustomerImage).messages({
            'string.base': errors.string.base()
        })
    })
}

module.exports = schema;
