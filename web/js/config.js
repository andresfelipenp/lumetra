// GitHub Actions reemplaza estos marcadores con los secretos del repositorio al publicar.
// También se pueden escribir en la app: Perfil → Conexiones (tienen prioridad).
// La clave «anon» de Supabase es pública por diseño (la seguridad la dan las políticas RLS).
export const CONFIG = {
  supabaseURL: '__SUPABASE_URL__',
  supabaseAnonKey: '__SUPABASE_ANON_KEY__',
  githubRepo: '__GITHUB_REPO__',
};
