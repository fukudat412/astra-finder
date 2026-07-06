//! Extension → category mapping (DESIGN §3.2). Categories are the palette
//! indices 0..=9; `other` (9) is the fallback.

pub const CATEGORY_COUNT: usize = 10;

pub const CODE: u8 = 0;
pub const DOCUMENT: u8 = 1;
pub const IMAGE: u8 = 2;
pub const AUDIO: u8 = 3;
pub const VIDEO: u8 = 4;
pub const ARCHIVE: u8 = 5;
pub const DATA: u8 = 6;
pub const BINARY: u8 = 7;
pub const CONFIG: u8 = 8;
pub const OTHER: u8 = 9;

/// Classify a file by its name. Handles dotfiles (`.gitignore`, `.env`) and
/// compound extensions (`archive.tar.gz` → archive) by taking the final segment.
pub fn category_for_name(name: &str) -> u8 {
    let lower = name.to_ascii_lowercase();

    // Whole-name matches that carry no conventional extension.
    match lower.as_str() {
        "makefile" | "dockerfile" | "cmakelists.txt" | "gemfile" | "rakefile" | "procfile" => {
            return CONFIG
        }
        "license" | "licence" | "copying" | "readme" | "changelog" | "authors" | "notice" => {
            return DOCUMENT
        }
        _ => {}
    }

    // Extension is everything after the last dot. For ".gitignore" this yields
    // "gitignore"; for "foo" (no dot) there is none → other.
    let ext = match lower.rsplit_once('.') {
        Some((_, e)) if !e.is_empty() => e,
        _ => return OTHER,
    };

    category_for_ext(ext)
}

/// Classify by a bare, already-lowercased extension (no dot).
pub fn category_for_ext(ext: &str) -> u8 {
    match ext {
        // 0 code
        "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "py" | "pyi" | "go" | "c" | "cc"
        | "cpp" | "cxx" | "h" | "hpp" | "hh" | "java" | "swift" | "kt" | "kts" | "rb" | "sh"
        | "bash" | "zsh" | "fish" | "vue" | "svelte" | "php" | "cs" | "scala" | "clj" | "cljs"
        | "ex" | "exs" | "erl" | "hs" | "lua" | "pl" | "pm" | "r" | "dart" | "m" | "mm" | "zig"
        | "nim" | "jl" | "sql" | "gradle" | "groovy" | "vim" | "el" | "asm" | "s" | "f90"
        | "glsl" | "vert" | "frag" | "wgsl" | "sol" => CODE,

        // 1 document
        "md" | "markdown" | "txt" | "text" | "pdf" | "doc" | "docx" | "rtf" | "tex" | "epub"
        | "pages" | "odt" | "org" | "rst" | "adoc" | "man" | "mobi" => DOCUMENT,

        // 2 image
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "heic" | "heif" | "raw" | "psd" | "ai"
        | "bmp" | "tif" | "tiff" | "ico" | "icns" | "cr2" | "nef" | "arw" | "dng" | "xcf"
        | "sketch" | "fig" | "eps" | "avif" => IMAGE,

        // 3 audio
        "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg" | "aiff" | "aif" | "opus" | "wma" | "alac"
        | "mid" | "midi" | "amr" => AUDIO,

        // 4 video
        "mp4" | "mov" | "mkv" | "avi" | "webm" | "m4v" | "wmv" | "flv" | "mpg" | "mpeg" | "3gp"
        | "vob" | "ogv" | "mts" | "m2ts" => VIDEO,

        // 5 archive
        "zip" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "7z" | "rar" | "dmg" | "pkg" | "iso"
        | "zst" | "lz" | "lzma" | "cab" | "deb" | "rpm" | "jar" | "war" | "whl" => ARCHIVE,

        // 6 data
        "json" | "jsonl" | "csv" | "tsv" | "xml" | "yaml" | "yml" | "toml" | "db" | "sqlite"
        | "sqlite3" | "parquet" | "avro" | "arrow" | "ndjson" | "geojson" | "proto" | "graphql"
        | "gql" | "hdf5" | "npy" | "npz" | "feather" => DATA,

        // 7 binary
        "app" | "exe" | "dylib" | "so" | "bin" | "wasm" | "o" | "a" | "obj" | "lib" | "class"
        | "pyc" | "pyo" | "node" | "dll" | "out" | "ko" | "elf" => BINARY,

        // 8 config
        "lock" | "plist" | "ini" | "cfg" | "conf" | "env" | "gitignore" | "gitattributes"
        | "editorconfig" | "dockerignore" | "npmrc" | "nvmrc" | "prettierrc" | "eslintrc"
        | "babelrc" | "properties" | "profile" | "bashrc" | "zshrc" | "htaccess" => CONFIG,

        // 9 other
        _ => OTHER,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_representative_extensions() {
        assert_eq!(category_for_name("main.rs"), CODE);
        assert_eq!(category_for_name("Notes.md"), DOCUMENT);
        assert_eq!(category_for_name("photo.HEIC"), IMAGE);
        assert_eq!(category_for_name("song.flac"), AUDIO);
        assert_eq!(category_for_name("clip.mov"), VIDEO);
        assert_eq!(category_for_name("bundle.tar.gz"), ARCHIVE);
        assert_eq!(category_for_name("data.parquet"), DATA);
        assert_eq!(category_for_name("libfoo.dylib"), BINARY);
        assert_eq!(category_for_name(".gitignore"), CONFIG);
        assert_eq!(category_for_name("Cargo.lock"), CONFIG);
        assert_eq!(category_for_name("mysterious"), OTHER);
        assert_eq!(category_for_name("Makefile"), CONFIG);
    }
}
