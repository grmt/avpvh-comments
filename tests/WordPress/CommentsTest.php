<?php

use function Avpvh\Comments\{allowed,handle,install,table};

class AvpvhCommentsTest extends WP_UnitTestCase
{
    private int $page;
    private int $editor;

    public static function wpSetUpBeforeClass($factory)
    {
        install();
    }
    public static function wpTearDownAfterClass()
    {
        global $wpdb;
        $wpdb->query($wpdb->prepare('DROP TABLE IF EXISTS %i', table()));
    }
    public function set_up()
    {
        parent::set_up();
        $this->editor = self::factory()->user->create(['role' => 'editor']);
        wp_set_current_user($this->editor);
        $this->page = self::factory()->post->create(['post_type' => 'page','post_status' => 'publish','post_content' => 'A sample passage.']);
    }
    public function testContributorReviewsButCannotEditOrReadRestrictedPages()
    {
        $other = self::factory()->post->create(['post_type' => 'page', 'post_status' => 'private']);
        $locked = self::factory()->post->create(['post_type' => 'page', 'post_status' => 'publish', 'post_password' => 'test-only']);
        $user = self::factory()->user->create(['role' => 'contributor']);
        wp_set_current_user($user);
        $this->assertFalse(current_user_can('edit_post', $this->page));
        $this->assertTrue(allowed($this->page));
        $this->assertFalse(allowed($other));
        $this->assertFalse(allowed($locked));
        $result = handle($this->page, ['op' => 'add', 'quote' => 'sample', 'text' => 'Question']);
        $note = handle($this->page, ['op' => 'reply', 'id' => $result['id'], 'rev' => 1, 'text' => 'Detail'])['notes'][0];
        $this->assertSame('wp-' . $user, $note['replies'][0]['key']);
        $note = handle($this->page, ['op' => 'vote', 'id' => $note['id'], 'rev' => $note['rev'], 'vote' => 'agree'])['notes'][0];
        $this->assertSame('agree', $note['votes']['wp-' . $user]['vote']);
        wp_set_current_user($this->editor);
        $this->assertSame($note, handle($this->page, [])['notes'][0]);
        $this->assertSame('A sample passage.', get_post($this->page)->post_content);
    }
    public function testDefaultAccessAndMemberOptIn()
    {
        $this->assertTrue(allowed($this->page));
        $subscriber = self::factory()->user->create(['role' => 'subscriber']);
        wp_set_current_user($subscriber);
        $this->assertFalse(allowed($this->page));
        $grant = fn($can, $page, $user) => $page === $this->page && $subscriber === $user;
        add_filter('avpvh_cmnt_can_review', $grant, 10, 3);
        try {
            $this->assertTrue(allowed($this->page));
            wp_set_current_user(0);
            $this->assertFalse(allowed($this->page));
        } finally {
            remove_filter('avpvh_cmnt_can_review', $grant);
        }
    }
    public function testKeepsContentAndTwoReviewsSeparate()
    {
        $post = get_post($this->page);
        $add = ['op' => 'add','text' => "Quote 'a' 🌳",'quote' => 'sample','author' => 'Fake'];
        $n = handle($this->page, $add)['notes'][0];
        $this->assertSame('wp-' . $this->editor, $n['key']);
        $this->assertSame($add['text'], $n['text']);
        $this->assertSame([], handle(self::factory()->post->create(['post_status' => 'publish']), [])['notes']);
        $vote = ['op' => 'vote','id' => $n['id'],'rev' => 1,'vote' => 'agree'];
        handle($this->page, $vote);
        wp_set_current_user(self::factory()->user->create(['role' => 'editor']));
        $vote['rev'] = 2;
        $vote['vote'] = 'discuss';
        $n = handle($this->page, $vote)['notes'][0];
        $this->assertCount(2, $n['votes']);
        $this->assertSame('open', $n['state']);
        $this->assertSame($post->post_content, get_post($this->page)->post_content);
        $this->expectException(DomainException::class);
        handle($this->page, $vote);
    }
    public function testTwoReviewersCanAnnotateTheSamePassage()
    {
        $other = self::factory()->user->create(['role' => 'contributor']);
        $add = ['op' => 'add', 'quote' => 'sample'];
        $first = handle($this->page, $add + ['text' => 'First']);
        wp_set_current_user($other);
        $second = handle($this->page, $add + ['text' => 'Second']);
        $this->assertNotSame($first['id'], $second['id']);
        $this->assertSame(['Second', 'First'], array_column($second['notes'], 'text'));
        $this->assertSame(['wp-' . $other, 'wp-' . $this->editor], array_column($second['notes'], 'key'));
        wp_set_current_user($this->editor);
        $this->assertSame($second['notes'], handle($this->page, [])['notes']);
    }

    public function testOverlappingRepliesCannotOverwriteEachOther()
    {
        $other = self::factory()->user->create(['role' => 'contributor']);
        $id = handle($this->page, ['op' => 'add', 'quote' => 'sample', 'text' => 'Question'])['id'];
        $reply = ['op' => 'reply', 'id' => $id, 'rev' => 1];

        // Force the other reviewer to save between our SELECT and UPDATE.
        $interleave = function ($sql) use ($other, $reply) {
            static $started = false;
            if (!$started && str_starts_with($sql, 'UPDATE `' . table() . '`')) {
                $started = true;
                wp_set_current_user($other);
                try {
                    handle($this->page, $reply + ['text' => 'First reply']);
                } finally {
                    wp_set_current_user($this->editor);
                }
            }
            return $sql;
        };
        add_filter('query', $interleave);
        try {
            handle($this->page, $reply + ['text' => 'My reply']);
            $this->fail('A stale write must be rejected.');
        } catch (DomainException $conflict) {
            $saved = handle($this->page, [])['notes'][0];
            $this->assertSame(['First reply'], array_column($saved['replies'], 'text'));
        } finally {
            remove_filter('query', $interleave);
        }

        $reply['rev'] = $saved['rev'];
        $updated = handle($this->page, $reply + ['text' => 'My reply'])['notes'][0];
        $this->assertSame(3, $updated['rev']);
        $this->assertSame(['First reply', 'My reply'], array_column($updated['replies'], 'text'));
        $this->assertSame(['wp-' . $other, 'wp-' . $this->editor], array_column($updated['replies'], 'key'));
    }

    public function testBrowserCannotImpersonateAnAssistant()
    {
        $this->expectException(InvalidArgumentException::class);
        handle($this->page, ['op' => 'list'], 'Codex');
    }

    public function testCanRemoveUnansweredNote()
    {
        $id = handle($this->page, ['op' => 'add','quote' => 'sample','text' => 'Question'])['id'];
        $result = handle($this->page, ['op' => 'remove','id' => $id,'rev' => 1]);
        $this->assertSame([], $result['notes']);
    }
    public function testUnauthorisedListDenied()
    {
        wp_set_current_user(0);
        $this->expectException(InvalidArgumentException::class);
        handle($this->page,[]);
    }
}
