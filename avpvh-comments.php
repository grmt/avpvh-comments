<?php

/**
 * Plugin Name: AV-PvH Comments
 * Plugin URI: https://github.com/grmt/avpvh-comments
 * Description: Gedeelde opmerkingen bij tekstselecties met een afzonderlijk oordeel per deelnemer.
 * Version: 1.1.0
 * Author: grmt
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Requires PHP: 8.4
 * Requires at least: 7.2
 * Text Domain: avpvh-comments
 * Update URI: https://github.com/grmt/avpvh-comments
 */

namespace Avpvh\Comments;

defined('ABSPATH') || exit;
require_once __DIR__ . '/includes/discussion.php';

function table(): string
{
    global $wpdb;
    // Keep the original table so an upgrade also retains old selections and replies.
    return $wpdb->prefix . 'rsp_dossier_notes';
}
function install(): void
{
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $name = table();
    $sql = $wpdb->prepare("CREATE TABLE IF NOT EXISTS %i (
        id bigint unsigned NOT NULL AUTO_INCREMENT,
        page_id bigint unsigned NOT NULL,
        rev bigint unsigned NOT NULL DEFAULT 1,
        body longtext NOT NULL,
        PRIMARY KEY (id),
        KEY by_page (page_id, id)
    ) ", $name) . $wpdb->get_charset_collate();
    if (!maybe_create_table($name, $sql)) {
        wp_die(esc_html__('De opslag voor opmerkingen kon niet worden aangemaakt.', 'avpvh-comments'));
    }
}
register_activation_hook(__FILE__, __NAMESPACE__ . '\\install');

function allowed(int $page): bool
{
    if (!is_user_logged_in() || $page < 1) {
        return false;
    }
    $p = get_post($page);
    if (!$p || !in_array($p->post_type, ['page','post'], true)
        || !in_array($p->post_status, ['publish','private'], true)
        || !current_user_can('read_post', $page) || post_password_required($p)) {
        return false;
    }
    return class_exists('AVPVH_Tenant_SSO') ? tenantAllowed($page) : standaloneAllowed($page);
}

function standaloneAllowed(int $page): bool
{
    // A missing tenant plugin must not accidentally broaden existing permissions.
    if (defined('AVPVH_TENANT_CONFIG') || is_file(WP_CONTENT_DIR . '/avpvh-tenant.php')) {
        return false;
    }
    // Contributors can review a published page without being allowed to edit it.
    $can_review = current_user_can('edit_posts') || current_user_can('edit_post', $page);
    return (bool) apply_filters('avpvh_cmnt_can_review', $can_review, $page, get_current_user_id());
}

/** @return array{?\AVPVH_Tenant_Content, ?\AVPVH_Tenant_Site} */
function tenantGuards(): array
{
    // The tenant plugin's instances are local to its bootstrap under WP-CLI.
    // Reuse the registered guards rather than recreating the page rules.
    $content = $site = null;
    foreach ($GLOBALS['wp_filter']['template_redirect']->callbacks ?? [] as $group) {
        foreach ($group as $hook) {
            $cb = $hook['function'];
            if (!is_array($cb) || $cb[1] !== 'guard_request') {
                continue;
            }
            if ($cb[0] instanceof \AVPVH_Tenant_Content) {
                $content = $cb[0];
            }
            if ($cb[0] instanceof \AVPVH_Tenant_Site) {
                $site = $cb[0];
            }
        }
    }
    return [$content, $site];
}

function tenantAllowed(int $page): bool
{
    [$content, $site] = tenantGuards();
    if (!$content) {
        return false;
    }
    $groups = \AVPVH_Tenant_SSO::user_groups(get_current_user_id());
    $config = \AVPVH_Tenant_Config::current();
    if (!$config || !$config->is_valid() || !\AVPVH_Tenant_SSO::role_for_groups($groups, $config)) {
        return false;
    }
    $mayEnter = !$config->get('members_only_site') || $site?->current_user_may_enter();
    return $mayEnter && !in_array($page, $content->hidden_ids(), true);
}

function enqueue(): void
{
    if (!is_singular(['page','post']) || is_feed() || is_embed() || is_preview()) {
        return;
    }
    $page = get_queried_object_id();
    if (!allowed($page)) {
        return;
    }
    $handle = 'avpvh-comments';
    wp_enqueue_script($handle, plugins_url('assets/notes.js', __FILE__), [], (string) filemtime(__DIR__ . '/assets/notes.js'), true);
    wp_add_inline_script($handle, 'window.avpvhComments=' . wp_json_encode([
        'page' => $page, 'nonce' => wp_create_nonce('avpvh_cmnt_notes_' . $page), 'ajax' => admin_url('admin-ajax.php', 'relative'),
        'style' => plugins_url('assets/notes.css', __FILE__) . '?v=' . filemtime(__DIR__ . '/assets/notes.css'),
        'tenant' => class_exists('AVPVH_Tenant_SSO'),'me' => wp_get_current_user()->display_name, 'actor' => 'wp-' . get_current_user_id(), 'canLink' => current_user_can('manage_options'),
        'states' => STATES,'votes' => VOTES,
    ]) . ';', 'before');
}
add_action('wp_enqueue_scripts', __NAMESPACE__ . '\\enqueue', 30);

final class NoteStorageException extends \RuntimeException
{
}

/** @param array<string,mixed> $row
 * @return array<string,mixed> */
function unpackRow(array $row): array
{
    return ['id' => (int) $row['id'],'rev' => (int) $row['rev']] + json_decode($row['body'], true, 32, JSON_THROW_ON_ERROR);
}
/** @return list<array<string,mixed>> */
function notes(int $page): array
{
    global $wpdb;
    $table = table();
    $rows = $wpdb->get_results($wpdb->prepare("SELECT id,rev,body FROM %i WHERE page_id=%d ORDER BY id DESC", $table, $page), ARRAY_A);
    if ($wpdb->last_error) {
        throw new NoteStorageException('Could not read comments.');
    }
    return array_values(array_map(unpackRow(...), $rows));
}
/** @return array{key:string,author:string,via:string,at:string} */
function reviewer(string $assistant): array
{
    $uid = get_current_user_id();
    $name = wp_get_current_user()->display_name;
    $actor = $name;
    $actorKey = 'wp-' . $uid;
    if ($assistant !== '') {
        if (!defined('WP_CLI') || !WP_CLI || !in_array('administrator', wp_get_current_user()->roles, true) || !in_array($assistant, ASSISTANTS, true)) {
            throw new \InvalidArgumentException('Onbekende assistent.');
        }
        $actor = $assistant;
        $actorKey = 'ai-' . $assistant;
    }
    return ['key' => $actorKey,'author' => $actor,'via' => $name,'at' => gmdate('c')];
}

/** @param array<string,mixed> $data
 * @return array{notes:list<array<string,mixed>>,id?:int} */
function handle(int $page, array $data, string $assistant = ''): array
{
    global $wpdb;
    $table = table();
    if (!allowed($page)) {
        throw new \InvalidArgumentException('Geen toegang tot deze pagina.');
    }
    $by = reviewer($assistant);
    $op = $data['op'] ?? 'list';
    if (defined('WP_CLI') && WP_CLI && $op !== 'list' && $assistant === '') {
        throw new \InvalidArgumentException('Geef de naam van de assistent op.');
    }
    if ($op === 'list') {
        return ['notes' => notes($page)];
    }
    if ($op === 'add') {
        $anchor = anchor($data);
        $obj = $by + ['original' => $anchor['quote'],'anchor' => $anchor,'text' => trim(field($data, 'text', 8000)),
            'state' => 'open','stateBy' => $by,'votes' => [],'replies' => []];
        if (!$wpdb->insert($table, ['page_id' => $page,'body' => json_encode($obj, JSON_THROW_ON_ERROR)])) {
            throw new NoteStorageException('Could not insert comments.');
        }
        $id = (int) $wpdb->insert_id;
    } else {
        $id = updateNote($page, $data, $by);
    }
    return ['id' => $id,'notes' => notes($page)];
}

/**
 * @param array<string,mixed> $data
 * @param array<string,string> $by
 */
function updateNote(int $page, array $data, array $by): int
{
    global $wpdb;
    $table = table();
    $id = (int) ($data['id'] ?? 0);
    $rev = (int) ($data['rev'] ?? 0);
    $where = ['id' => $id,'page_id' => $page,'rev' => $rev];
    $raw = $wpdb->get_var($wpdb->prepare("SELECT body FROM %i WHERE id=%d AND page_id=%d AND rev=%d", $table, $id, $page, $rev));
    if ($wpdb->last_error) {
        throw new NoteStorageException('Could not read the comment.');
    }
    if (!$raw) {
        throw new \DomainException();
    }
    $obj = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    $obj = change($obj, $data, $by, current_user_can('manage_options'));
    // Check the revision again at write time in case another reviewer saved first.
    $ok = $data['op'] === 'remove' ? $wpdb->delete($table, $where)
        : $wpdb->update($table, ['rev' => $rev + 1,'body' => json_encode($obj, JSON_THROW_ON_ERROR)], $where);
    if ($ok === false) {
        throw new NoteStorageException('Could not update comments.');
    }
    if ($ok !== 1) {
        throw new \DomainException();
    }
    return $id;
}

function ajax(): void
{
    $page = absint($_POST['page'] ?? 0);
    nocache_headers();
    if (!allowed($page) || !check_ajax_referer('avpvh_cmnt_notes_' . $page, 'nonce', false)) {
        wp_send_json_error('Geen toegang of sessie verlopen. Vernieuw de pagina.', 403);
    }
    try {
        $data = json_decode(wp_unslash((string) ($_POST['payload'] ?? '')), true, 16, JSON_THROW_ON_ERROR);
        if (!is_array($data)) {
            throw new \InvalidArgumentException('Ongeldige gegevens.');
        }
        wp_send_json_success(handle($page, $data));
    } catch (\DomainException $e) {
        wp_send_json_error('Een ander heeft deze opmerking gewijzigd. Je tekst blijft staan. Controleer de nieuwe versie en probeer opnieuw.', 409);
    } catch (\InvalidArgumentException $e) {
        wp_send_json_error($e->getMessage(), 400);
    } catch (\Throwable $e) {
        wp_send_json_error('Opslaan of ophalen mislukt. Probeer het opnieuw.',500);
    }
}
add_action('wp_ajax_avpvh_cmnt_notes',__NAMESPACE__ . '\\ajax');
