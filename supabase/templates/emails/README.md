# Templates de correo de Supabase Auth

Correos transaccionales de autenticación con la marca Teknergy (azul `#172C6B`, naranja del logo `#D9431A`).
Funcionan en modo claro y oscuro, y en móvil.

> Estos archivos **no se aplican solos** al hacer push. En el proyecto hosteado se cargan a mano en
> **Supabase Dashboard → Authentication → Emails → Templates**: elegís cada pestaña, pegás el asunto y el HTML, y guardás.

| Pestaña en Supabase | Archivo | Asunto sugerido | Cuándo se envía |
|---|---|---|---|
| Confirm signup | `confirm-signup.html` | Confirmá tu cuenta en Teknergy | Un cliente se registra en la tienda |
| Invite user | `invite.html` | Te invitaron a Teknergy | Un admin invita a un empleado |
| Reset password | `reset-password.html` | Restablecé tu contraseña de Teknergy | "Olvidé mi contraseña" |
| Magic link | `magic-link.html` | Tu enlace de acceso a Teknergy | Inicio de sesión sin contraseña |
| Change email address | `email-change.html` | Confirmá tu nuevo correo en Teknergy | Un usuario cambia su correo |

## Variables de Supabase usadas

- `{{ .ConfirmationURL }}` — enlace de acción (todos).
- `{{ .Email }}` — correo del usuario (todos).
- `{{ .NewEmail }}` — correo nuevo (solo `email-change.html`).

## Notas

- El logo se carga desde `https://planillademosv.vercel.app/pwa-192x192.png`. Si cambia el dominio de Vercel, actualizalo en los 5 archivos.
- Los textos no prometen un tiempo exacto de vencimiento ("vence pronto") porque depende de `Email OTP Expiration` en Auth.
- Para que los correos salgan sin el límite de 2/hora hace falta SMTP custom (Authentication → Emails → SMTP Settings).
