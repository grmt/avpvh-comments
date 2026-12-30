# AV-PvH Comments

Select a passage on a WordPress page or post, leave an inline note and ask other reviewers for feedback. The interface is in Dutch. Notes use a separate table, so they do not appear in the post body, public comments, feeds or print layout.

## Access

- On standalone WordPress sites, Contributors, Authors, Editors and Administrators can review published pages and posts they are allowed to read. A custom role with `edit_posts` or permission to edit the specific post can also review it. This grants no additional editing rights.
- Subscribers and guests have no access by default. Sites can use the `avpvh_cmnt_can_review` filter, which receives the default decision, post ID and user ID after the login, read and password checks.
- With AV-PvH Members in tenant mode, the existing site and page membership rules apply. Local Contributor permissions do not override those rules.
- New reviewers can see earlier comments on a page. Each record stores the selected passage and surrounding text, author and account ID, comment, timestamp, status, votes and replies. These are shared with all reviewers of the page, including after the page changes. Deactivating the plugin keeps the records.

## Installation

Install the plugin ZIP on a WordPress site with PHP 8.4 or newer and mbstring. Activate the plugin and open a published page while signed in. If upgrading from the initial prototype, deactivate that plugin first. This version reuses the existing annotation table. Keep only one version active.

Use **+ Opmerking** after selecting text, or open **Opmerkingen** to view all discussions. **Mijn oordeel** records each person's opinion separately from **Behandelstatus**. If an edit made the passage ambiguous, use **Opnieuw koppelen** to associate the discussion with another selection. The original quotation remains available.

## Reviewing together

Two reviewers can each add a comment to the same passage. Each comment has its own author and discussion. If two people reply to the same comment from the same revision, the first save succeeds. The other reviewer keeps their draft and can check the refreshed discussion before submitting again. The same revision check protects votes, status changes, relinking and deletion.

Use **Opnieuw laden** for an immediate refresh. The open panel also checks for changes every 30 seconds while the page is visible and you are not writing or using a dropdown.

## Development

Run `composer install`, `vendor/bin/phpunit` and `vendor/bin/phpstan analyse`. After `npm ci`, run `npm run test:unit` for the request tests and `npm test` for the browser test with Google Chrome installed. Tests use synthetic text.

The CI workflow calls the shared plugin checks and quality workflows in grmt/wp-plugin-ci. The WordPress integration suite uses the WordPress test database and must only be run in a disposable test environment. The release workflow packages the tested build when a version tag is pushed.

## Installing from Git

For AV-PvH tenants, set `AVPVH_DEPLOY_HOST`, `AVPVH_DEPLOY_SITE` and `AVPVH_DEPLOY_URL` locally. Run `tools/deploy.sh --check` to verify the exact commit, CI result, ZIP transfer and destination without installing. Run `tools/deploy.sh` to install the tested main branch. An explicit branch name selects a different tested revision. Use trusted branches only. The command needs local Git, authenticated GitHub CLI and SSH access to the tenant. It does not store a GitHub token in WordPress. The initial switch leaves the earlier prototype installed but inactive.
