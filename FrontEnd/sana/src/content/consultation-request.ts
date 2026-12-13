/**
 * Copy for the public appointment request flow.
 * Kept separate from components for content updates without UI changes.
 */

export const REQUEST_CONTENT = {
  typeSelection: {
    eyebrow: "Proceso de admisión",
    title: "Solicitud de primera cita",
    description:
      "Para brindarte la mejor atención, necesitamos saber quién recibirá el acompañamiento psicológico.",
    options: {
      self: {
        title: "Solicito para mí",
        description:
          "Soy mayor de edad y busco acompañamiento psicológico personal.",
      },
      guardian: {
        title: "Para un menor de edad a mi cargo",
        description:
          "Soy madre, padre o familiar a cargo y solicito atención para un menor de 18 años.",
      },
    },
    confidentialityNote:
      "La Fundación Dejando Huellas Felices trata tus datos de forma confidencial, según su Política de Tratamiento de Datos Personales.",
  },

  selfForm: {
    eyebrow: "Atención individual",
    title: "Solicitar cita",
    description:
      "Completa la siguiente información para iniciar tu proceso. Tratamos tus datos de forma confidencial.",
    sections: {
      personal: "Datos personales",
      contact: "Contacto",
      detail: "Detalle",
    },
    fields: {
      fullName: "Nombre completo",
      identityDocument: "Número de identificación",
      birthDate: "Fecha de nacimiento",
      email: "Correo electrónico",
      phone: "Teléfono de contacto",
      residenceZone: "Zona de residencia",
      consultationReason: "Motivo de consulta",
    },
    reasonHint:
      "Opcional. Si lo deseas, cuéntanos brevemente el motivo de tu solicitud.",
    submit: "Enviar solicitud",
    cancel: "Cancelar",
  },

  guardianForm: {
    eyebrow: "Solicitud para menores",
    title: "Nueva consulta",
    description:
      "Estás iniciando el proceso para solicitar una cita psicológica para un menor de edad. Como madre, padre o familiar a cargo, necesitamos validar tu identidad antes de continuar.",
    steps: ["Identificación", "Detalle y autorización"],
    sections: {
      guardian: "Datos del acudiente",
      minor: "Datos del menor",
      detail: "Detalle y autorización",
    },
    fields: {
      fullName: "Nombre completo",
      identityDocument: "Documento de identidad",
      relationship: "Parentesco con el menor",
      email: "Correo electrónico",
      phone: "Teléfono de contacto",
      minorFullName: "Nombre del menor",
      minorBirthDate: "Fecha de nacimiento del menor",
      residenceZone: "Zona de residencia",
      consultationReason: "Motivo de consulta",
    },
    privacyNote:
      "Los datos proporcionados están protegidos por el secreto profesional y las normativas vigentes de protección de datos.",
    nextStep: "Siguiente paso",
    previousStep: "Paso anterior",
    submit: "Enviar solicitud",
  },

   success: {
    title: "Solicitud enviada con éxito",
    description:
      "Tu solicitud quedó pendiente de horario. Asistencia administrativa te contactará para coordinar la fecha y la hora.",
    confirmedTitle: "¡Tu cita quedó confirmada!",
    confirmedDescriptionPrefix: "Te esperamos el",
    confirmedDescriptionSuffix:
      "Te enviaremos la confirmación a tu correo electrónico.",
    referenceLabel: "Número de solicitud",
    referenceHint: "Guarda este número para futuras referencias.",
    backHome: "Volver al inicio",
  },
} as const;