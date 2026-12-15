import { FEATURES } from "@/config/features";

/** Labels and links for public navigation. */

export const PUBLIC_NAV = {
  logo: {
    src: "/brand/logo-horizontal.png",
    alt: "Fundación Dejando Huellas Felices",
  },
  links: [
    { label: "Quiénes somos", href: "/#about" },
    ...(FEATURES.programs ? [{ label: "Programas", href: "/#programs" }] : []),
    { label: "Noticias", href: "/#news" },
    { label: "Contacto", href: "/#contact" },
  ],
  login: "Ingresar",
  loginHref: "/iniciar-sesion",
  staffAccess: "Personal autorizado",
  staffHref: "/iniciar-sesion",
  staffHint: "Acceso para el equipo",
  requesterAccess: "Consultantes",
  requesterHref: "/iniciar-sesion",
  requesterHint: "Mis citas y mis datos",
  donate: "Dona aquí",
} as const;