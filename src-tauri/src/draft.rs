use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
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
    pub fn load(&self) -> io::Result<Snapshot> {
        Ok(serde_json::from_reader(&self.file)?)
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
    let restored = Draft::recover(dir.path()).unwrap().pop().unwrap();
    assert_eq!(restored.load().unwrap().xml, "two");
    restored.clear().unwrap();
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}
