//! 草稿文件存储：一个目录里放若干 `.excalidraw` 文件（就是 Excalidraw 的标准 JSON）。
//!
//! 目录默认是 `~/Documents/ResearchDrafts`，可用环境变量 `RESEARCH_DRAFT_DIR` 覆盖。

use serde::Serialize;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::State;

pub const EXTENSION: &str = "excalidraw";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DraftMeta {
    pub name: String,
    /// 最后修改时间，毫秒时间戳
    pub modified: u64,
    pub size: u64,
}

pub struct DraftStore {
    dir: PathBuf,
    /// 串行化写入，避免两次保存同时 rename 同一个文件
    write_lock: Mutex<()>,
}

impl DraftStore {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            write_lock: Mutex::new(()),
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// 校验文件名并拼出完整路径。只接受目录内的 `xxx.excalidraw`，拒绝任何路径分隔符。
    pub fn path_for(&self, name: &str) -> Result<PathBuf, String> {
        let stem = name
            .strip_suffix(&format!(".{EXTENSION}"))
            .ok_or_else(|| format!("草稿文件名必须以 .{EXTENSION} 结尾：{name}"))?;
        let invalid = stem.is_empty()
            || stem.starts_with('.')
            || name.len() > 255
            || name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '\0'));
        if invalid {
            return Err(format!("非法的草稿文件名：{name}"));
        }
        Ok(self.dir.join(name))
    }

    pub fn list(&self) -> io::Result<Vec<DraftMeta>> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let mut drafts = Vec::new();
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if self.path_for(&name).is_err() {
                continue;
            }
            let meta = entry.metadata()?;
            if !meta.is_file() {
                continue;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            drafts.push(DraftMeta {
                name,
                modified,
                size: meta.len(),
            });
        }
        drafts.sort_by(|a, b| b.modified.cmp(&a.modified).then(a.name.cmp(&b.name)));
        Ok(drafts)
    }

    pub fn read(&self, name: &str) -> Result<String, String> {
        let path = self.path_for(name)?;
        fs::read_to_string(&path).map_err(|e| format!("读取 {} 失败：{e}", path.display()))
    }

    /// 原子写入：先写同目录下的临时文件并 fsync，再 rename 覆盖。
    /// 中途崩溃或断电时，旧文件保持完整，不会出现写了一半的草稿。
    pub fn write(&self, name: &str, content: &str) -> Result<(), String> {
        let path = self.path_for(name)?;
        let _guard = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let result = (|| -> io::Result<()> {
            fs::create_dir_all(&self.dir)?;
            let tmp = self.dir.join(format!(".{name}.tmp"));
            let mut file = File::create(&tmp)?;
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, &path)
        })();
        result.map_err(|e| format!("写入 {} 失败：{e}", path.display()))
    }
}

#[tauri::command]
pub fn drafts_dir(store: State<'_, DraftStore>) -> String {
    store.dir().to_string_lossy().into_owned()
}

// 文件读写声明为 async，让 Tauri 在后台线程执行，不阻塞主线程（界面）。

#[tauri::command]
pub async fn list_drafts(store: State<'_, DraftStore>) -> Result<Vec<DraftMeta>, String> {
    store.list().map_err(|e| format!("列出草稿失败：{e}"))
}

#[tauri::command]
pub async fn read_draft(store: State<'_, DraftStore>, name: String) -> Result<String, String> {
    store.read(&name)
}

#[tauri::command]
pub async fn write_draft(
    store: State<'_, DraftStore>,
    name: String,
    content: String,
) -> Result<(), String> {
    store.write(&name, &content)
}

#[tauri::command]
pub fn draft_path(store: State<'_, DraftStore>, name: String) -> Result<String, String> {
    store
        .path_for(&name)
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store() -> (DraftStore, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "research-draft-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        (DraftStore::new(dir.join("drafts")), dir)
    }

    #[test]
    fn rejects_bad_names() {
        let (store, _) = temp_store();
        for bad in [
            "a.json",
            ".excalidraw",
            ".hidden.excalidraw",
            "../x.excalidraw",
            "a/b.excalidraw",
            "a\\b.excalidraw",
            "a:b.excalidraw",
        ] {
            assert!(store.path_for(bad).is_err(), "{bad} 应被拒绝");
        }
        assert!(store.path_for("2026-12-18 推导.excalidraw").is_ok());
    }

    #[test]
    fn list_on_missing_dir_is_empty() {
        let (store, _) = temp_store();
        assert_eq!(store.list().unwrap(), Vec::new());
    }

    #[test]
    fn write_read_list_roundtrip() {
        let (store, root) = temp_store();
        store.write("a.excalidraw", "{\"v\":1}").unwrap();
        store.write("a.excalidraw", "{\"v\":2}").unwrap();
        store.write("b.excalidraw", "{}").unwrap();
        // 非草稿文件和临时文件不应出现在列表里
        fs::write(store.dir().join("notes.txt"), "x").unwrap();

        assert_eq!(store.read("a.excalidraw").unwrap(), "{\"v\":2}");
        let mut names: Vec<_> = store.list().unwrap().into_iter().map(|d| d.name).collect();
        names.sort();
        assert_eq!(names, ["a.excalidraw", "b.excalidraw"]);
        assert!(!store.dir().join(".a.excalidraw.tmp").exists());

        fs::remove_dir_all(root).unwrap();
    }
}
