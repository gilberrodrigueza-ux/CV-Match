// Configuración del modo servicio (cuentas, IA incluida y membresía).
// Con "activo: false" la web funciona como antes: perfiles en el navegador y claves propias.
// Estos valores son públicos (no son secretos): la clave "anon" de Supabase está protegida por las reglas de la base de datos.
export const SERVICIO = {
  activo: false,
  supabaseUrl: "",          // ej. https://abcdefgh.supabase.co
  supabaseAnonKey: "",      // Supabase → Project Settings → API → anon public
  apiUrl: "",               // dirección del Worker, ej. https://api.baulashift.com
  paddleToken: "",          // Paddle → Developer tools → Authentication → client-side token
  paddlePrecioPro: "",      // Paddle → Catalog → producto Pro → price ID (pri_...)
  paddleSandbox: true,      // true mientras pruebas con el entorno de pruebas de Paddle
  precioProTexto: "US$9 al mes",
  correoSoporte: "",        // ej. hola@baulashift.com
};
