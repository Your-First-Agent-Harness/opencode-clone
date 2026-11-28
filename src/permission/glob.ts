/**
 * 最小 glob 匹配(D10),零依赖。
 * 路径语义(默认):单星不跨斜杠、问号匹配单字符、双星跨目录、
 * 双星加斜杠的前缀形式可匹配零段目录(gitignore 风格)。
 * 命令语义(starCrossesSlash):bash 命令没有路径段概念,星号匹配任意字符。
 *
 * 注:正则统一用 new RegExp 字符串构造,避开 Bun 1.1.x 对含模板插值字符的
 * 正则字面量的解析问题。注意本注释不能出现星号紧跟斜杠的序列,否则会提前结束块注释。
 */

const DOUBLE_STAR = "::DOUBLE_STAR::";
const DOUBLE_STAR_SLASH = "::DOUBLE_STAR_SLASH::";
// 正则特殊字符(不含 * 和 ?,它们作为通配符单独处理)
const SPECIAL_CHARS = new RegExp("[.^$+{}()|\\[\\]\\\\]", "g");

export function globToRegExp(
  glob: string,
  options: { starCrossesSlash?: boolean } = {},
): RegExp {
  let escaped = glob
    .replace(SPECIAL_CHARS, "\\$&")
    .replace(new RegExp("\\*\\*/", "g"), DOUBLE_STAR_SLASH)
    .replace(new RegExp("\\*\\*", "g"), DOUBLE_STAR);

  if (options.starCrossesSlash) {
    escaped = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
  } else {
    escaped = escaped.replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
  }

  escaped = escaped
    .replace(new RegExp(DOUBLE_STAR_SLASH, "g"), "(?:.*/)?")
    .replace(new RegExp(DOUBLE_STAR, "g"), ".*");
  return new RegExp(`^${escaped}$`);
}

export function globMatch(
  glob: string,
  value: string,
  options: { starCrossesSlash?: boolean } = {},
): boolean {
  return globToRegExp(glob, options).test(value);
}
