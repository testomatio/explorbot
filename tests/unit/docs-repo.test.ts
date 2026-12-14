import { describe, expect, it } from 'bun:test';
import { parseDocsRepoUrl } from '../../src/utils/docs-repo.ts';

describe('parseDocsRepoUrl', () => {
  it('reads owner, repo, branch and subpath from a GitHub tree URL', () => {
    expect(parseDocsRepoUrl('https://github.com/testomatio/doc-map/tree/main/wiki')).toEqual({
      cloneUrl: 'https://github.com/testomatio/doc-map.git',
      branch: 'main',
      subpath: 'wiki',
      name: 'github.com_testomatio_doc-map',
    });
  });

  it('clones the whole default branch when only the repository is given', () => {
    expect(parseDocsRepoUrl('https://github.com/testomatio/doc-map')).toEqual({
      cloneUrl: 'https://github.com/testomatio/doc-map.git',
      branch: undefined,
      subpath: undefined,
      name: 'github.com_testomatio_doc-map',
    });
    expect(parseDocsRepoUrl('https://gitlab.com/team/handbook.git')?.cloneUrl).toBe('https://gitlab.com/team/handbook.git');
  });

  it('accepts an scp-style URL and a GitLab sub-path', () => {
    expect(parseDocsRepoUrl('git@github.com:testomatio/doc-map.git')).toEqual({
      cloneUrl: 'git@github.com:testomatio/doc-map.git',
      branch: undefined,
      subpath: undefined,
      name: 'github.com_testomatio_doc-map',
    });
    expect(parseDocsRepoUrl('https://gitlab.com/team/handbook/-/tree/master/product')).toMatchObject({ branch: 'master', subpath: 'product' });
  });

  it('returns null for local directories and anything that is not a repository URL', () => {
    expect(parseDocsRepoUrl('docs')).toBeNull();
    expect(parseDocsRepoUrl('C:\\Work\\docs')).toBeNull();
    expect(parseDocsRepoUrl('/home/me/docs')).toBeNull();
    expect(parseDocsRepoUrl('https://github.com/onlyowner')).toBeNull();
    expect(parseDocsRepoUrl('ftp://example.com/a/b')).toBeNull();
  });
});
