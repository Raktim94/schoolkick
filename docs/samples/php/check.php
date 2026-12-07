<?php
// Runs the PHP and WordPress samples against a live SchoolKick. Used by CI (e2e/samples.mjs); reads BASE, KEY, TEACHER_EMAIL, PASSWORD from the environment.
require __DIR__ . '/schoolkick.php';
$school = ['base' => getenv('BASE'), 'key' => getenv('KEY')];
function check(bool $ok, string $what): void { if (!$ok) { fwrite(STDERR, "FAILED: $what\n"); exit(1); } echo "ok: $what\n"; }

// plain PHP
$bad = schoolkick_enrol_student($school, 'X', 'P1', '6A');
check($bad['ok'] === false && count($bad['issues']) >= 1, 'a bad row is refused with its problems');
$dry = schoolkick_enrol_student($school, 'Pia Php', 'P1', '6A', 'Pam Php', 'pam.php@samples.test', true);
check($dry['ok'] === true && $dry['dryRun'] === true, 'a dry run passes and creates nothing');
$ok = schoolkick_enrol_student($school, 'Pia Php', 'P1', '6A', 'Pam Php', 'pam.php@samples.test');
check($ok['ok'] === true && count($ok['newAccounts']) === 1, 'a student is enrolled with a new parent account');
check(schoolkick_sign_in($school, getenv('TEACHER_EMAIL'), 'wrong wrong wrong')['ok'] === false, 'a wrong password is refused');
$in = schoolkick_sign_in($school, getenv('TEACHER_EMAIL'), getenv('PASSWORD'), null, '/timetable');
check($in['ok'] === true && str_contains($in['appUrl'], '/api/v1/sso/consume?token='), 'a right password returns the one-time link');

// WordPress plugin, with the few WordPress functions it uses replaced by small stand-ins (curl for the HTTP call, a recorded redirect)
define('ABSPATH', __DIR__);
define('SCHOOLKICK_URL', getenv('BASE'));
define('SCHOOLKICK_KEY', getenv('KEY'));
class WP_Error {}
$GLOBALS['sk_redirect'] = null; $GLOBALS['sk_shortcode'] = null;
function is_wp_error($x) { return $x instanceof WP_Error; }
function wp_json_encode($x) { return json_encode($x); }
function wp_remote_post(string $url, array $a) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_POST => true, CURLOPT_POSTFIELDS => $a['body'], CURLOPT_HTTPHEADER => array_map(fn ($k, $v) => "$k: $v", array_keys($a['headers']), $a['headers'])]);
    $body = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
    return ['code' => $code, 'body' => $body];
}
function wp_remote_retrieve_response_code($r) { return $r['code']; }
function wp_remote_retrieve_body($r) { return $r['body']; }
function add_shortcode($n, $f) { $GLOBALS['sk_shortcode'] = $f; }
function add_action($n, $f) {}
function add_filter($n, $f) {}
function wp_unslash($x) { return $x; }
function sanitize_email($x) { return $x; }
function wp_verify_nonce($n, $a) { return true; }
function wp_get_referer() { return 'https://site.example/login'; }
function home_url($p = '') { return 'https://site.example' . $p; }
function wp_parse_url($u, $c = -1) { return parse_url($u, $c); }
function add_query_arg($k, $v, $url) { return $url . '?' . $k . '=' . $v; }
function wp_safe_redirect($u) { $GLOBALS['sk_redirect'] = $u; throw new Exception('redirect'); }
function esc_html($x) { return htmlspecialchars((string) $x); }
function esc_url($x) { return $x; }
function admin_url($p) { return 'https://site.example/wp-admin/' . $p; }
function wp_nonce_field() { return ''; }
require dirname(__DIR__) . '/wordpress/schoolkick-sso.php';

check(str_contains(($GLOBALS['sk_shortcode'])(), 'name="password"'), 'the [schoolkick_login] form renders');
$wp = schoolkick_wp_enrol_student('Wes Wordpress', 'W1', '6A', 'Wanda Wordpress', 'wanda.wp@samples.test');
check($wp['ok'] === true, 'the WordPress helper enrols a student');
$wpBad = schoolkick_wp_enrol_student('X', 'W2', '6A');
check($wpBad['ok'] === false && !empty($wpBad['issues']), 'the WordPress helper reports problems');
$_POST = ['email' => getenv('TEACHER_EMAIL'), 'password' => getenv('PASSWORD'), '_wpnonce' => 'x'];
try { schoolkick_handle_login(); } catch (Exception $e) {}
check(is_string($GLOBALS['sk_redirect']) && str_contains($GLOBALS['sk_redirect'], '/api/v1/sso/consume?token='), 'a right password redirects into the app');
$_POST['password'] = 'wrong wrong wrong'; $GLOBALS['sk_redirect'] = null;
try { schoolkick_handle_login(); } catch (Exception $e) {}
check(str_contains((string) $GLOBALS['sk_redirect'], 'sk_error='), 'a wrong password goes back with a message');
echo "all samples ok\n";
