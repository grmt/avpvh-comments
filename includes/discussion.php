<?php

namespace Avpvh\Comments;

defined('ABSPATH') || exit;

const ASSISTANTS = ['Claude','Codex','Agy'];
const STATES = ['open' => 'Nog behandelen','discuss' => 'Bespreken','done' => 'Verwerkt','reject' => 'Niet akkoord'];
const VOTES = ['agree' => 'Akkoord','discuss' => 'Bespreken','reject' => 'Niet akkoord'];

/** @param array<string,mixed> $data */
function field(array $data, string $key, int $max, bool $empty = false): string
{
    $v = $data[$key] ?? '';
    if (!is_string($v) || mb_strlen($v) > $max || (!$empty && trim($v) === '') || str_contains($v, chr(0))) {
        throw new \InvalidArgumentException('Vul het veld in en controleer de lengte van de tekst.');
    }
    return $v; // Plain text. JSON transport and textContent only, no HTML parsing.
}
/** @param array<string,string> $options */
function option(array $options, mixed $value): string
{
    if (!is_string($value) || !isset($options[$value])) {
        throw new \InvalidArgumentException('Ongeldige keuze.');
    }
    return $value;
}
/** @param array<string,mixed> $data
 * @return array{quote:string,pre:string,post:string} */
function anchor(array $data): array
{
    return ['quote' => field($data, 'quote', 5000),'pre' => field($data, 'pre', 120, true),'post' => field($data, 'post', 120, true)];
}

/**
 * @param array<string,mixed> $obj
 * @param array<string,mixed> $data
 * @param array<string,string> $by
 * @return array<string,mixed>
 */
function change(array $obj, array $data, array $by, bool $admin): array
{
    $actorKey = $by['key'];
    $op = $data['op'] ?? null;
    switch ($op) {
        case 'reply':
            $obj['replies'][] = $by + ['text' => trim(field($data, 'text', 8000))];
            break;
        case 'vote':
            if (($data['vote'] ?? null) === 'clear') {
                unset($obj['votes'][$actorKey]);
            } else {
                $obj['votes'][$actorKey] = $by + ['vote' => option(VOTES, $data['vote'] ?? null)];
            }
            break;
        case 'state':
            $obj['state'] = option(STATES, $data['state'] ?? null);
            $obj['stateBy'] = $by;
            break;
        case 'link':
            if ($actorKey !== $obj['key'] && !$admin) {
                throw new \InvalidArgumentException('Alleen de auteur of de beheerder kan de passage opnieuw koppelen.');
            }
            $obj['anchor'] = anchor($data);
            $obj['linkedBy'] = $by;
            break;
        case 'remove':
            if ($actorKey !== $obj['key'] || $obj['replies'] || $obj['votes'] || $obj['stateBy']['key'] !== $actorKey) {
                throw new \InvalidArgumentException('Alleen eigen opmerkingen zonder reacties of beoordelingen kunnen worden verwijderd.');
            }
            break;
        default: throw new \InvalidArgumentException('Onbekende actie.');
    }

    return $obj;
}
