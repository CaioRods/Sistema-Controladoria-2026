import { createClient } from '@supabase/supabase-js';

// Cron da Vercel: mantém o banco do Supabase acordado.
// Usa a função pública "ping" (só devolve a hora), porque a tabela
// app_data agora exige login.
export default async function handler(req, res) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      error: "Supabase environment variables are not set on Vercel."
    });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { data, error } = await supabase.rpc('ping');
    if (error) throw error;

    return res.status(200).json({
      success: true,
      message: "Supabase pinged successfully to prevent sleep.",
      timestamp: new Date().toISOString(),
      data
    });
  } catch (err) {
    return res.status(500).json({
      error: "Failed to ping Supabase: " + err.message
    });
  }
}
