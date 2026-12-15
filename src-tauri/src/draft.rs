use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Seek, Write},
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize)]
pub struct Snapshot {
    pub title: String,
    pub xml: String,
}

// Keep a lock on the current inode so another running instance skips live drafts.
pub struct Draft {
    path: PathBuf,
    file: fs::File,
}
impl Draft {
    pub fn load(current: &mut Option<Self>) -> io::Result<Option<Snapshot>> {
        // A failed recovery must not bind the unread file to a blank editor.
        let Some(mut draft) = current.take() else {
            return Ok(None);
        };
        draft.file.rewind()?;
        let data = serde_json::from_reader(&draft.file)?;
        *current = Some(draft);
        Ok(Some(data))
    }
    pub fn clear(self) -> io::Result<()> {
        fs::remove_file(self.path)
    }
    pub fn write(dir: &Path, current: &mut Option<Self>, data: Snapshot) -> io::Result<()> {
        fs::create_dir_all(dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&mut tmp, &data)?;
        tmp.flush()?;
        tmp.as_file().sync_all()?;
        tmp.as_file().try_lock().map_err(io::Error::from)?;
        let path = current.as_ref().map(|d| d.path.clone()).unwrap_or_else(|| {
            dir.join(format!(
                "{}.json",
                tmp.path().file_name().unwrap().to_string_lossy()
            ))
        });
        let file = if current.is_some() {
            tmp.persist(&path)?
        } else {
            tmp.persist_noclobber(&path)?
        };
        *current = Some(Self { path, file });
        Ok(())
    }
    pub fn recover(dir: &Path) -> io::Result<Vec<Self>> {
        if !dir.exists() {
            return Ok(vec![]);
        }
        let mut drafts = Vec::new();
        for item in fs::read_dir(dir)? {
            let item = item?;
            let path = item.path();
            if !item.file_type()?.is_file() || path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            let file = fs::File::open(&path)?;
            if file.try_lock().is_ok() {
                drafts.push(Self { path, file })
            }
        }
        Ok(drafts)
    }
}
#[test]
fn recovers_only_closed_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let mut draft = None;
    for xml in ["one", "two"] {
        Draft::write(
            dir.path(),
            &mut draft,
            Snapshot {
                title: "中文".into(),
                xml: xml.into(),
            },
        )
        .unwrap();
        assert!(Draft::recover(dir.path()).unwrap().is_empty());
    }
    drop(draft);
    let mut restored = Draft::recover(dir.path()).unwrap().pop();
    for _ in 0..2 {
        assert_eq!(Draft::load(&mut restored).unwrap().unwrap().xml, "two");
    }
    restored.unwrap().clear().unwrap();
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn malformed_draft_is_detached_and_kept() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("broken.json");
    fs::write(&path, b"{").unwrap();
    let mut draft = Draft::recover(dir.path()).unwrap().pop();
    assert!(Draft::load(&mut draft).is_err());
    assert!(draft.is_none());
    assert_eq!(fs::read(path).unwrap(), b"{");
}
