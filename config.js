// The only file with deployment values. All three are public: the project URL, the approve function's URL
// and the project's public anon key (a public key, not a secret; never put a service_role or secret key here).
// The anon key stays a placeholder in the repo: scripts/publish-approve-site.sh writes the real one into the
// published copy only. While the placeholder is here the page refuses to start and makes no network call.
export const SUPABASE_URL = "https://ldepibnbpjidaysamolh.supabase.co";
export const APPROVE_URL = "https://ldepibnbpjidaysamolh.supabase.co/functions/v1/approve";
export const ANON_KEY = "sb_publishable_1EmFzNCp3KmayfxnN1kp-w_NHB2F06A";
