<?php

$dir = getenv('WP_TESTS_DIR');
define('WP_TESTS_PHPUNIT_POLYFILLS_PATH', getenv('WP_TESTS_PHPUNIT_POLYFILLS_PATH'));
require_once $dir . '/includes/functions.php';
tests_add_filter('muplugins_loaded', static function () {
    require_once dirname(__DIR__, 2) . '/avpvh-comments.php';
});
require $dir . '/includes/bootstrap.php';
