<?php
// Website samples for plain PHP 8 (needs the curl extension). Run on YOUR server, never in the browser: they carry the API key.
//   require 'schoolkick.php';
//   $school = ['base' => 'https://your-school.example', 'key' => getenv('SCHOOLKICK_KEY')];
//
// Needs a key with the scopes: auth:login (sign-in), people:write (enrolment). Make one under Website and AI in the app.

function schoolkick_call(array $school, string $path, ?array $body = null): array {
    $ch = curl_init(rtrim($school['base'], '/') . '/api/v1' . $path);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $school['key'], 'Content-Type: application/json'],
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$status, is_string($raw) ? json_decode($raw, true) : null];
}

/**
 * Check a teacher, parent or student password and get the one-time link into the app.
 * Redirect the visitor to 'appUrl': it opens a page with a Continue button, and pressing it signs them in once (the link lasts 5 minutes).
 * If the person uses two-step sign-in the first reply has 'mfaRequired' => true: ask for the 6-digit code and call again with $code.
 */
function schoolkick_sign_in(array $school, string $email, string $password, ?string $code = null, ?string $next = null): array {
    [$status, $data] = schoolkick_call($school, '/public/auth/login', array_filter(
        ['email' => $email, 'password' => $password, 'code' => $code, 'next' => $next], fn ($v) => $v !== null));
    if ($status === 200) return ['ok' => true, 'user' => $data['user'], 'appUrl' => $data['appUrl']];
    if ($status === 401 && ($data['error']['code'] ?? '') === 'mfa_required') return ['ok' => false, 'mfaRequired' => true];
    if ($status === 401) return ['ok' => false, 'message' => $data['error']['message'] ?? 'Email or password is incorrect'];
    throw new RuntimeException("SchoolKick answered $status: " . ($data['error']['message'] ?? 'no details'));
}

/**
 * Enrol a student with their class and parent in one call. Missing classes and parent accounts are created, and nothing is
 * created at all if the row has a problem (the problems come back in 'issues'). Pass $dryRun = true to only check.
 */
function schoolkick_enrol_student(array $school, string $name, string $studentId, string $class, string $parentName = '', string $parentEmail = '', bool $dryRun = false): array {
    [$status, $data] = schoolkick_call($school, '/public/learners' . ($dryRun ? '?dryRun=1' : ''), [
        'name' => $name, 'externalId' => $studentId, 'classes' => [$class],
        'guardians' => $parentEmail === '' ? [] : [['email' => $parentEmail, 'name' => $parentName]],
    ]);
    if ($status === 201) return ['ok' => true, 'dryRun' => $data['dryRun'] ?? false, 'created' => $data['created'] ?? 0, 'newAccounts' => $data['newAccounts'] ?? []];
    if ($status === 400 && ($data['error']['code'] ?? '') === 'invalid_rows') return ['ok' => false, 'issues' => $data['error']['issues']];
    throw new RuntimeException("SchoolKick answered $status: " . ($data['error']['message'] ?? 'no details'));
}
