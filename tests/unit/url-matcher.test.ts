import { beforeEach, describe, expect, it } from 'bun:test';
import { ConfigParser } from '../../src/config';
import { normalizeUrl } from '../../src/state-manager';
import { extractStatePath, generalizeSegment, generalizeUrl, hasDynamicUrlSegment, isDynamicSegment, isSameHostFamily, isSamePageFamily, matchesAnyPattern, matchesNavigationUrl, matchesUrl } from '../../src/utils/url-matcher';

describe('url-matcher', () => {
  beforeEach(() => {
    const instance = ConfigParser.getInstance();
    (instance as any).config = { ...(instance as any).config, dynamicPageRegex: undefined };
  });

  describe('isDynamicSegment', () => {
    it('detects numeric segments', () => {
      expect(isDynamicSegment('123')).toBe(true);
      expect(isDynamicSegment('0')).toBe(true);
      expect(isDynamicSegment('999999')).toBe(true);
    });

    it('detects UUIDs', () => {
      expect(isDynamicSegment('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(isDynamicSegment('123E4567-E89B-12D3-A456-426614174000')).toBe(true);
    });

    it('detects ULIDs', () => {
      expect(isDynamicSegment('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(true);
    });

    it('detects hex IDs (4+ chars)', () => {
      expect(isDynamicSegment('70dae98a')).toBe(true);
      expect(isDynamicSegment('cddb14a6')).toBe(true);
      expect(isDynamicSegment('507f1f77bcf86cd799439011')).toBe(true);
      expect(isDynamicSegment('aababeac')).toBe(true);
    });

    it('rejects short letters-only hex that spells a word', () => {
      expect(isDynamicSegment('feed')).toBe(false);
      expect(isDynamicSegment('cafe')).toBe(false);
      expect(isDynamicSegment('dead')).toBe(false);
      expect(isDynamicSegment('facade')).toBe(false);
      expect(isDynamicSegment('abcd')).toBe(false);
    });

    it('detects hex-prefixed slugs (8+ hex before dash)', () => {
      expect(isDynamicSegment('95ef0c94-mobile')).toBe(true);
      expect(isDynamicSegment('cddb14a6-quality-suite-20260408')).toBe(true);
    });

    it('detects short mixed alphanumerics', () => {
      expect(isDynamicSegment('x7f2')).toBe(true);
      expect(isDynamicSegment('abc123')).toBe(true);
      expect(isDynamicSegment('t1')).toBe(true);
    });

    it('rejects plain words', () => {
      expect(isDynamicSegment('login')).toBe(false);
      expect(isDynamicSegment('about')).toBe(false);
      expect(isDynamicSegment('users')).toBe(false);
      expect(isDynamicSegment('dashboard')).toBe(false);
      expect(isDynamicSegment('new-test')).toBe(false);
    });

    it('rejects version segments', () => {
      expect(isDynamicSegment('v1')).toBe(false);
      expect(isDynamicSegment('v2')).toBe(false);
      expect(isDynamicSegment('V3')).toBe(false);
    });

    it('still detects real ids alongside version segments', () => {
      expect(isDynamicSegment('1a2b3c4d')).toBe(true);
      expect(isDynamicSegment('8471')).toBe(true);
    });

    it('user dynamicPageRegex extends the built-in patterns', () => {
      const instance = ConfigParser.getInstance();
      (instance as any).config = { ...(instance as any).config, dynamicPageRegex: '^custom-\\d+$' };

      expect(isDynamicSegment('custom-42')).toBe(true);
      expect(isDynamicSegment('custom-X')).toBe(false);
      expect(isDynamicSegment('123')).toBe(true);
      expect(isDynamicSegment('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(isDynamicSegment('login')).toBe(false);
    });
  });

  describe('hasDynamicUrlSegment', () => {
    it('returns true when any segment is dynamic', () => {
      expect(hasDynamicUrlSegment('/users/1')).toBe(true);
      expect(hasDynamicUrlSegment('/items/550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(hasDynamicUrlSegment('/suite/70dae98a/edit')).toBe(true);
    });

    it('returns false for fully static URLs', () => {
      expect(hasDynamicUrlSegment('/about')).toBe(false);
      expect(hasDynamicUrlSegment('/users/profile')).toBe(false);
      expect(hasDynamicUrlSegment('/projects/new')).toBe(false);
    });

    it('ignores empty segments from leading/trailing slashes', () => {
      expect(hasDynamicUrlSegment('/')).toBe(false);
      expect(hasDynamicUrlSegment('/about/')).toBe(false);
    });
  });

  describe('generalizeSegment', () => {
    it('maps numeric to \\d+', () => {
      expect(generalizeSegment('123')).toBe('\\d+');
      expect(generalizeSegment('0')).toBe('\\d+');
    });

    it('maps UUID to [a-f0-9-]+', () => {
      expect(generalizeSegment('550e8400-e29b-41d4-a716-446655440000')).toBe('[a-f0-9-]+');
    });

    it('maps ULID to [0-9A-HJKMNP-TV-Z]+', () => {
      expect(generalizeSegment('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe('[0-9A-HJKMNP-TV-Z]+');
    });

    it('maps plain hex to [a-f0-9]+', () => {
      expect(generalizeSegment('70dae98a')).toBe('[a-f0-9]+');
      expect(generalizeSegment('abcd')).toBe('[a-f0-9]+');
    });

    it('maps everything else to [^/]+', () => {
      expect(generalizeSegment('95ef0c94-mobile')).toBe('[^/]+');
      expect(generalizeSegment('x7f2')).toBe('[^/]+');
    });
  });

  describe('generalizeUrl', () => {
    it('rewrites only dynamic segments', () => {
      expect(generalizeUrl('/users/1')).toBe('/users/\\d+');
      expect(generalizeUrl('/users/1/posts/42')).toBe('/users/\\d+/posts/\\d+');
      expect(generalizeUrl('/items/550e8400-e29b-41d4-a716-446655440000/edit')).toBe('/items/[a-f0-9-]+/edit');
    });

    it('leaves static URLs unchanged', () => {
      expect(generalizeUrl('/about')).toBe('/about');
      expect(generalizeUrl('/users/profile')).toBe('/users/profile');
      expect(generalizeUrl('/projects/new')).toBe('/projects/new');
    });

    it('handles trailing slash', () => {
      expect(generalizeUrl('/users/1/')).toBe('/users/\\d+/');
    });

    it('preserves empty segments from double slashes', () => {
      expect(generalizeUrl('/')).toBe('/');
    });
  });

  describe('matchesUrl', () => {
    it('matches wildcard', () => {
      expect(matchesUrl('*', '/anything')).toBe(true);
    });

    it('matches exact (case-insensitive, trailing slash tolerant)', () => {
      expect(matchesUrl('/About', '/about')).toBe(true);
      expect(matchesUrl('/about/', '/about')).toBe(true);
    });

    it('matches prefix /x/*', () => {
      expect(matchesUrl('/users/*', '/users/123')).toBe(true);
      expect(matchesUrl('/users/*', '/users')).toBe(true);
      expect(matchesUrl('/users/*', '/posts/1')).toBe(false);
    });

    it('matches regex with ^ prefix', () => {
      expect(matchesUrl('^/users/\\d+$', '/users/42')).toBe(true);
      expect(matchesUrl('^/users/\\d+$', '/users/foo')).toBe(false);
    });

    it('matches regex with ~...~ delimiters', () => {
      expect(matchesUrl('~/users/\\d+~', '/users/42')).toBe(true);
      expect(matchesUrl('~/users/\\d+~', '/users/foo')).toBe(false);
    });

    it('falls back to micromatch glob', () => {
      expect(matchesUrl('/{foo,bar}', '/foo')).toBe(true);
      expect(matchesUrl('/{foo,bar}', '/baz')).toBe(false);
    });

    it('ignores query string on path when pattern has no query', () => {
      expect(matchesUrl('/users/sign_in', '/users/sign_in?info=You+must+be+logged+in')).toBe(true);
      expect(matchesUrl('/users/*', '/users/123?tab=profile')).toBe(true);
    });
  });

  describe('extractStatePath', () => {
    it('returns the path when already relative', () => {
      expect(extractStatePath('/dashboard')).toBe('/dashboard');
    });

    it('collapses repeated leading slashes for path-like URLs', () => {
      expect(extractStatePath('///series/page/57/')).toBe('/series/page/57/');
    });

    it('strips host from absolute URL, keeps hash', () => {
      expect(extractStatePath('https://example.com/page#section')).toBe('/page#section');
    });

    it('collapses repeated leading slashes in absolute URL paths', () => {
      expect(extractStatePath('https://example.com///series/page/57/')).toBe('/series/page/57/');
    });

    it('returns original string when URL is unparseable', () => {
      expect(extractStatePath('not a url')).toBe('not a url');
    });
  });

  describe('matchesNavigationUrl', () => {
    it('accepts a fragment added by a client-side router when none was requested', () => {
      expect(matchesNavigationUrl('/todomvc/', '/todomvc/#/')).toBe(true);
    });

    it('requires an explicitly requested fragment', () => {
      expect(matchesNavigationUrl('/todomvc/#/active', '/todomvc/#/completed')).toBe(false);
    });

    it('compares absolute and relative URLs by path', () => {
      expect(matchesNavigationUrl('/users', 'https://example.test/users#details')).toBe(true);
    });

    it('accepts a query the app appended when none was requested', () => {
      expect(matchesNavigationUrl('/', '/?session=8f2c1e&ws=1')).toBe(true);
      expect(matchesNavigationUrl('http://localhost:3050', 'http://localhost:3050/?session=8f2c1e&ws=1')).toBe(true);
    });

    it('still requires the path to match when a query was appended', () => {
      expect(matchesNavigationUrl('/billing', '/login?redirect=/billing')).toBe(false);
    });

    it('requires an explicitly requested query', () => {
      expect(matchesNavigationUrl('/search?q=shoes', '/search?q=hats')).toBe(false);
    });

    it('accepts a record the application redirected to from its collection', () => {
      expect(matchesNavigationUrl('/#/orders', '/#/orders/01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(true);
      expect(matchesNavigationUrl('/users', '/users/42')).toBe(true);
    });

    it('rejects a named child that is not a record', () => {
      expect(matchesNavigationUrl('/users', '/users/settings')).toBe(false);
    });

    it('rejects a record of a different collection', () => {
      expect(matchesNavigationUrl('/#/orders', '/#/invoices/01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(false);
    });

    it('requires the exact record when one was named', () => {
      expect(matchesNavigationUrl('/#/orders/01ARZ3NDEKTSV4RRFFQ69G5FAV', '/#/orders/01BX5ZZKBKACTAV9WEVGEMMVRZ')).toBe(false);
    });

    it('accepts any page covered by a wildcard pattern', () => {
      expect(matchesNavigationUrl('/runs/*/launch', '/runs/8f2c1e/launch')).toBe(true);
      expect(matchesNavigationUrl('/runs/*/launch', '/runs/8f2c1e')).toBe(false);
      expect(matchesNavigationUrl('**/launch', '/projects/demo/runs/8f2c1e/launch')).toBe(true);
      expect(matchesNavigationUrl('/launch/*', '/launch/8f2c1e?tab=2')).toBe(true);
    });

    it('accepts any page covered by a regex pattern', () => {
      expect(matchesNavigationUrl('^/projects/[^/]+/runs/[^/]+/launch$', '/projects/demo/runs/8f2c1e/launch')).toBe(true);
      expect(matchesNavigationUrl('^/projects/[^/]+/runs/[^/]+/launch$', '/projects/demo/runs')).toBe(false);
    });
  });

  describe('matchesAnyPattern', () => {
    it('matches a slash-less normalized URL against a leading-slash pattern', () => {
      expect(matchesAnyPattern(['/launch/*'], 'launch/8f2c1e')).toBe(true);
      expect(matchesAnyPattern(['**/launch'], 'runs/8f2c1e/launch')).toBe(true);
      expect(matchesAnyPattern(['/launch/*', '/settings'], 'https://app.test/settings')).toBe(true);
    });

    it('matches nothing without patterns', () => {
      expect(matchesAnyPattern([], '/launch/8f2c1e')).toBe(false);
      expect(matchesAnyPattern(['/launch/*'], '/runs')).toBe(false);
    });
  });

  describe('normalizeUrl', () => {
    it('treats repeated leading slashes as a relative path, not a protocol-relative URL', () => {
      expect(normalizeUrl('///series/page/57/')).toBe('series/page/57');
      expect(normalizeUrl('/series/page/57/')).toBe('series/page/57');
    });
  });

  describe('isSamePageFamily', () => {
    it('matches URLs differing only in a dynamic id segment', () => {
      expect(isSamePageFamily('/plans/7a6c9c45', '/plans/aababeac')).toBe(true);
      expect(isSamePageFamily('/suite/c05b7ef5', '/suite/95ef0c94-mobile')).toBe(true);
    });

    it('rejects URLs from different pages', () => {
      expect(isSamePageFamily('/plans/7a6c9c45', '/plans')).toBe(false);
      expect(isSamePageFamily('/plans/new/manual', '/plans/a57eab1a')).toBe(false);
    });

    it('rejects URLs differing in a static segment', () => {
      expect(isSamePageFamily('/projects/alpha/plans', '/projects/beta/plans')).toBe(false);
    });

    it('matches identical URLs and ignores query and hash', () => {
      expect(isSamePageFamily('/plans', '/plans/')).toBe(true);
      expect(isSamePageFamily('/plans/123?tab=tests', '/plans/123#details')).toBe(true);
    });

    it('does not match a static route with a dynamic detail route', () => {
      expect(isSamePageFamily('/plans/new', '/plans/a57eab1a')).toBe(false);
    });
  });
  describe('isSameHostFamily', () => {
    it('matches a host with its www redirect target', () => {
      expect(isSameHostFamily('https://www.example.com/', 'https://example.com')).toBe(true);
      expect(isSameHostFamily('https://example.com/', 'https://www.example.com')).toBe(true);
    });

    it('matches a subdomain with its parent domain', () => {
      expect(isSameHostFamily('https://app.example.com/dashboard', 'https://example.com')).toBe(true);
    });

    it('matches across schemes', () => {
      expect(isSameHostFamily('https://example.com/', 'http://example.com')).toBe(true);
    });

    it('rejects sibling subdomains', () => {
      expect(isSameHostFamily('https://app.example.com/', 'https://auth.example.com')).toBe(false);
    });

    it('rejects a host that only shares a suffix without a dot boundary', () => {
      expect(isSameHostFamily('https://example.com.evil.test/', 'https://example.com')).toBe(false);
      expect(isSameHostFamily('https://notexample.com/', 'https://example.com')).toBe(false);
    });

    it('keeps ports significant', () => {
      expect(isSameHostFamily('http://localhost:3000/', 'http://localhost:3001')).toBe(false);
      expect(isSameHostFamily('http://localhost:3000/', 'http://localhost:3000')).toBe(true);
    });

    it('rejects urls without a host', () => {
      expect(isSameHostFamily('/login', 'https://example.com')).toBe(false);
      expect(isSameHostFamily('https://example.com/', '')).toBe(false);
    });
  });
});
