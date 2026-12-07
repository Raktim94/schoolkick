<?php
/**
 * Plugin Name: SchoolKick sign-in and enrolment
 * Description: A [schoolkick_login] form that checks a teacher, parent or student password with SchoolKick and sends them into the app,
 *              and schoolkick_wp_enrol_student() to add a student with their class and parent (call it from your admission form plugin).
 *
 * Install: copy this file to wp-content/mu-plugins/ (or wp-content/plugins/schoolkick-sso/ and activate it), then add two lines to wp-config.php:
 *   define('SCHOOLKICK_URL', 'https://your-school.example');
 *   define('SCHOOLKICK_KEY', 'sk_...');      // a key with the auth:login and people:write scopes. It stays on the server.
 */
if (!defined('ABSPATH')) exit;

function schoolkick_wp_call(string $path, array $body): array {
    $res = wp_remote_post(rtrim(SCHOOLKICK_URL, '/') . '/api/v1' . $path, [
        'timeout' => 15,
        'headers' => ['Authorization' => 'Bearer ' . SCHOOLKICK_KEY, 'Content-Type' => 'application/json'],
        'body'    => wp_json_encode($body),
    ]);
    if (is_wp_error($res)) return [0, null];
    return [(int) wp_remote_retrieve_response_code($res), json_decode(wp_remote_retrieve_body($res), true)];
}

/** Add a student with their class and parent. Returns ['ok' => true] or ['ok' => false, 'issues' => [...]]. */
function schoolkick_wp_enrol_student(string $name, string $studentId, string $class, string $parentName = '', string $parentEmail = ''): array {
    [$status, $data] = schoolkick_wp_call('/public/learners', [
        'name' => $name, 'externalId' => $studentId, 'classes' => [$class],
        'guardians' => $parentEmail === '' ? [] : [['email' => $parentEmail, 'name' => $parentName]],
    ]);
    if ($status === 201) return ['ok' => true];
    return ['ok' => false, 'issues' => $data['error']['issues'] ?? [['message' => $data['error']['message'] ?? 'SchoolKick could not be reached']]];
}

/** The form. Put [schoolkick_login] on any page. */
add_shortcode('schoolkick_login', function () {
    $msg = isset($_GET['sk_error']) ? '<p role="alert">' . esc_html(wp_unslash($_GET['sk_error'])) . '</p>' : '';
    return $msg . '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">'
        . '<input type="hidden" name="action" value="schoolkick_login">' . wp_nonce_field('schoolkick_login', '_wpnonce', true, false)
        . '<label>Email <input type="email" name="email" required autocomplete="username"></label>'
        . '<label>Password <input type="password" name="password" required autocomplete="current-password"></label>'
        . '<label>Two-step code (if you use one) <input name="code" inputmode="numeric" autocomplete="one-time-code"></label>'
        . '<button type="submit">Sign in to SchoolKick</button></form>';
});

/** The form posts here, for visitors who are not signed in to WordPress. */
function schoolkick_handle_login(): void {
    $back = wp_get_referer() ?: home_url('/');
    if (!wp_verify_nonce($_POST['_wpnonce'] ?? '', 'schoolkick_login')) { wp_safe_redirect(add_query_arg('sk_error', rawurlencode('Please try again.'), $back)); exit; }
    $email = sanitize_email(wp_unslash($_POST['email'] ?? ''));
    $code  = preg_replace('/\s+/', '', wp_unslash($_POST['code'] ?? ''));
    [$status, $data] = schoolkick_wp_call('/public/auth/login', array_filter(
        ['email' => $email, 'password' => wp_unslash($_POST['password'] ?? ''), 'code' => $code ?: null], fn ($v) => $v !== null));
    if ($status === 200 && !empty($data['appUrl'])) {
        // The app opens on a page with a Continue button, so a mail scanner that follows the link cannot use it up.
        add_filter('allowed_redirect_hosts', fn ($hosts) => array_merge($hosts, [wp_parse_url(SCHOOLKICK_URL, PHP_URL_HOST)]));
        wp_safe_redirect($data['appUrl']); exit;
    }
    $why = ($data['error']['code'] ?? '') === 'mfa_required' ? 'Type the 6-digit code from your authenticator app.' : ($status === 401 ? 'Email or password is incorrect.' : 'Sign-in is unavailable right now. Try again soon.');
    wp_safe_redirect(add_query_arg('sk_error', rawurlencode($why), $back)); exit;
}
add_action('admin_post_nopriv_schoolkick_login', 'schoolkick_handle_login');
add_action('admin_post_schoolkick_login', 'schoolkick_handle_login');
