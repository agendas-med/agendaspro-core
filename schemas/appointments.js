const Joi = require("joi");
const errors = require("../utils/errors"); // Importe o arquivo de erros

let schema = {
  create: Joi.object({
    customer_id: Joi.number().integer().required().messages({
      "number.base": errors.integer.base(),
      "number.integer": errors.integer.integer(),
      "any.required": errors.string.empty(),
    }),
    customer_name: Joi.string()
      .min(3)
      .max(255)
      .required()
      .messages({
        "string.base": errors.string.base(),
        "string.min": errors.string.min(3),
        "string.max": errors.string.max(255),
        "any.required": errors.string.empty(),
      }),
    // Hora de parede da empresa: YYYY-MM-DD, com ou sem HH:mm[:ss]. Data inexistente (31/02) é recusada aqui.
    date: Joi.string()
      .pattern(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/)
      .custom((value, helpers) => {
        const iso = value.replace(" ", "T").concat(value.length === 10 ? "T00:00" : "", "Z");
        const parsed = new Date(iso);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value.slice(0, 10)) ? value : helpers.error("string.pattern.base");
      })
      .required()
      .messages({
        "string.base": errors.string.base(),
        "string.empty": errors.string.empty(),
        "string.pattern.base": "Informe uma data e um horário válidos.",
        "any.required": errors.string.empty(),
      }),
    duration: Joi.number().integer().min(1).max(10080).required().messages({
      "number.base": errors.integer.base(),
      "number.max": "A duração do agendamento deve ser de no máximo 7 dias.",
      "number.integer": errors.integer.integer(),
      "number.min": "A duração do serviço deve ser no mínimo 1 minuto.",
      "any.required": errors.string.empty(),
    }),
    observations: Joi.string().allow("").messages({
      "string.base": errors.string.base(),
    }),
    services: Joi.array()
      .items(
        Joi.object({
          id: Joi.number().integer().required().messages({
            "number.base": errors.integer.base(),
            "number.integer": errors.integer.integer(),
            "any.required": errors.string.empty(),
          }),
          company_id: Joi.number().integer().allow(null).messages({
            "number.base": errors.integer.base(),
            "number.integer": errors.integer.integer(),
          }),
          name: Joi.string()
            .min(3)
            .max(255)
            .required()
            .messages({
              "string.base": errors.string.empty(),
              "string.empty": errors.string.empty(),
              "string.min": errors.string.min(3),
              "string.max": errors.string.max(255),
              "any.required": errors.string.empty(),
            }),
          value: Joi.number().precision(2).min(0).required().messages({
            "number.base": errors.integer.base(),
            "number.min": "O valor do serviço deve ser maior ou igual a 0.",
            "any.required": errors.string.empty(),
          }),
          cost: Joi.number().precision(2).min(0).required().messages({
            "number.base": errors.integer.base(),
            "number.min": "O valor do serviço deve ser maior ou igual a 0.",
            "any.required": errors.string.empty(),
          }),
          observations: Joi.string().allow(null, "").messages({
            "string.base": errors.string.empty(),
          }),
          duration: Joi.number().integer().min(1).required().messages({
            "number.base": errors.integer.base(),
            "number.integer": errors.integer.integer(),
            "number.min": "A duração do serviço deve ser no mínimo 1 minuto.",
            "any.required": errors.string.empty(),
          }),
          requires_location: Joi.any().optional(),
          accepts_quantity: Joi.any().optional(),
          // Colunas da página pública (F3) vêm junto quando o front reenvia a linha do serviço; ignoradas aqui.
          public_description: Joi.any().strip(),
          online_booking: Joi.any().strip(),
          deposit_cents: Joi.any().strip(),
          measurement_unit: Joi.string().allow(null, "").optional(),
          quantity: Joi.number().integer().min(1).allow(null, "").optional(),
        }).messages({
          "object.base": errors.object.base(),
        }),
      )
      .min(1)
      .required()
      .messages({
        "array.base": errors.array.base(),
        "array.min": "É necessário selecionar pelo menos um serviço.",
        "any.required": errors.string.empty(),
      }),
    status: Joi.string()
      .valid("agendado", "iniciado", "realizado", "cancelado", "pendente_pagamento")
      .required()
      .messages({
        "any.only":
          'Selecione um status válido para o agendamento.',
        "any.required": errors.string.empty(),
      }),
    // F2: profissional (da mesma empresa, validado no serviço). Ausente na edição = mantém o atual.
    professional_id: Joi.number().integer().positive().allow(null).messages({
      "number.base": errors.integer.base(),
      "number.integer": errors.integer.integer(),
    }),
    zip_code: Joi.string()
      .pattern(/^\d{5}-?\d{3}$/)
      .allow(null, "")
      .messages({
        "string.pattern.base": errors.string.pattern(),
      }),
    address: Joi.string()
      .max(255)
      .allow(null, "")
      .messages({
        "string.max": errors.string.max(255),
      }),
    number: Joi.string()
      .max(20)
      .allow(null, "")
      .messages({
        "string.max": errors.string.max(20),
      }),
    complement: Joi.string()
      .max(100)
      .allow(null, "")
      .messages({
        "string.max": errors.string.max(100),
      }),
    city: Joi.string()
      .max(100)
      .allow(null, "")
      .messages({
        "string.max": errors.string.max(100),
      }),
    state: Joi.string()
      .length(2)
      .uppercase()
      .allow(null, "")
      .messages({
        "string.length": errors.string.length(2),
        "string.uppercase": errors.string.uppercase(),
      }),
  }),
};

module.exports = schema;
