<?php

namespace Avpvh\Comments\Tests;

use PHPUnit\Framework\TestCase;

use function Avpvh\Comments\{anchor,change,field};

final class DiscussionTest extends TestCase
{
    private const AUTHOR = ['key' => 'wp-2','author' => 'Alex'];
    private const PEER = ['key' => 'wp-3','author' => 'Alex'];
    private const NOTE = self::AUTHOR + ['original' => 'oud','stateBy' => self::AUTHOR,'votes' => [],'replies' => [],'state' => 'open'];

    public function testOpinionsBelongToAccountsEvenForIdenticalDisplayNames(): void
    {
        $n = change(self::NOTE, ['op' => 'vote','vote' => 'agree'], self::AUTHOR, false);
        $n = change($n, ['op' => 'vote','vote' => 'reject'], self::PEER, false);
        $n = change($n, ['op' => 'state','state' => 'done'], self::PEER, false);
        self::assertSame('done', $n['state']);
        self::assertSame('agree', $n['votes']['wp-2']['vote']);
        self::assertSame('reject', $n['votes']['wp-3']['vote']);
        $n = change($n, ['op' => 'vote','vote' => 'clear'], self::PEER, false);
        self::assertSame(['wp-2'], array_keys($n['votes']));
    }
    public function testQuotedTextAndContextArePreserved(): void
    {
        $a = anchor(['quote' => " <a> 🍀 100% ",'pre' => 'abc']);
        self::assertSame(['quote' => " <a> 🍀 100% ",'pre' => 'abc','post' => ''], $a);
        $n = change(self::NOTE, ['op' => 'link','quote' => 'nieuw'], self::AUTHOR, false);
        self::assertSame('oud', $n['original']);
        self::assertSame('nieuw', $n['anchor']['quote']);
        $n = change($n, ['op' => 'link','quote' => 'nieuwste'], self::PEER, true);
        self::assertSame('wp-3', $n['linkedBy']['key']);
    }
    public function testAnotherReaderCannotMoveTheSelection(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        change(self::NOTE, ['op' => 'link','quote' => 'nieuw'], self::PEER, false);
    }
    public function testAReplyProtectsTheDiscussionFromDeletion(): void
    {
        $n = change(self::NOTE, ['op' => 'reply','text' => ' Nieuw ','author' => 'vervalst'], self::PEER, false);
        self::assertSame('Nieuw', $n['replies'][0]['text']);
        self::assertSame('Alex', $n['replies'][0]['author']);
        $this->expectException(\InvalidArgumentException::class);
        change($n, ['op' => 'remove'], self::AUTHOR, true);
    }
    public function testRejectsMalformedRequests(): void
    {
        foreach ([['op' => 'reply','text' => '  '],['op' => 'link','quote' => str_repeat('a', 5001)],['op' => 'reply','text' => []],['op' => 'vote','vote' => 'yes'],['op' => 'state','state' => 'approved'],['op' => 'invalid']] as $data) {
            try {
                change(self::NOTE, $data, self::AUTHOR, false);
                self::fail('Request accepted');
            } catch (\InvalidArgumentException $e) {
                self::assertNotSame('',$e->getMessage());
            }
        }
        self::assertSame('🧩',field(['x' => '🧩'],'x',1));
    }
}
