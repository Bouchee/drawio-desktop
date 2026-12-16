//! Page revisions are scoped to a file and a physical page, independent of the
//! selector (ID, name or index). The final disk commit still checks every byte.
use crate::Result;
use roxmltree::Document;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

#[derive(Default)]
pub struct Reads(HashMap<PathBuf, HashMap<usize, [u8; 32]>>);

pub fn validate(xml: &str, root: &str) -> Result<()> {
    let doc = parse(xml, root)?;
    if root == "mxfile" {
        if !doc
            .root_element()
            .children()
            .any(|node| node.has_tag_name("diagram"))
        {
            return Err("Invalid XML: missing diagram page".into());
        }
        for page in doc
            .root_element()
            .children()
            .filter(|node| node.has_tag_name("diagram"))
        {
            let mut models = page.children().filter(|node| node.is_element());
            if models
                .next()
                .is_some_and(|node| !node.has_tag_name("mxGraphModel"))
                || models.next().is_some()
                || page
                    .children()
                    .any(|n| n.is_text() && !n.text().unwrap_or("").trim().is_empty())
            {
                return Err("Invalid XML: expected a single expanded mxGraphModel per page".into());
            }
        }
    }
    Ok(())
}

fn parse<'a>(xml: &'a str, root: &str) -> Result<Document<'a>> {
    let doc = Document::parse(xml).map_err(|e| format!("Invalid XML: {e}"))?;
    if !doc.root_element().has_tag_name(root) {
        return Err(format!("Invalid XML: expected {root}").into());
    }
    Ok(doc)
}

fn revision(bytes: &[u8], index: usize, offset: usize) -> Result<[u8; 32]> {
    let doc = parse(std::str::from_utf8(bytes)?, "mxfile")?;
    let mut pages = doc
        .root_element()
        .children()
        .filter(|n| n.has_tag_name("diagram"));
    let page = pages.clone().nth(index).ok_or("Missing page")?.range();
    if page.start != offset {
        return Err("Ambiguous XML page location".into());
    }
    // Include document metadata and the original opening tag, but no sibling contents.
    let mut hash = Sha256::new();
    let first = pages.next().ok_or("Missing diagram")?.range();
    let last = pages
        .next_back()
        .map(|p| p.range())
        .unwrap_or_else(|| first.clone());
    hash.update(&bytes[..first.start]);
    hash.update(&bytes[page]);
    hash.update(&bytes[last.end..]);
    Ok(hash.finalize().into())
}

impl Reads {
    pub fn record(
        &mut self,
        path: PathBuf,
        bytes: &[u8],
        index: usize,
        offset: usize,
    ) -> Result<()> {
        let hash = revision(bytes, index, offset)?;
        self.0.entry(path).or_default().insert(index, hash);
        Ok(())
    }

    pub fn committed(&mut self, path: &Path, index: Option<usize>) {
        // A write never grants a new read. Recreating a file invalidates every old page.
        if let Some(index) = index {
            if let Some(entries) = self.0.get_mut(path) {
                entries.remove(&index);
            }
        } else {
            self.0.remove(path);
        }
    }

    pub fn check(&self, path: &Path, bytes: &[u8], index: usize, offset: usize) -> Result<()> {
        let hash = revision(bytes, index, offset)?;
        if self.0.get(path).and_then(|versions| versions.get(&index)) != Some(&hash) {
            return Err("Page not read or changed since last read. Call get_page on the target page before set_page.".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strict_parser_rejects_invalid_tokens_and_nested_documents() {
        for xml in [
            r#"<mxGraphModel 1bad="x"/>"#,
            "<mxGraphModel>]]></mxGraphModel>",
            "<mxGraphModel/><mxGraphModel/>",
            "<!DOCTYPE x [<!ENTITY a 'x'>]><mxGraphModel>&a;</mxGraphModel>",
        ] {
            assert!(validate(xml, "mxGraphModel").is_err(), "{xml}");
        }
        assert!(validate(
            "<mxfile><diagram><mxGraphModel/><mxGraphModel/></diagram></mxfile>",
            "mxfile"
        )
        .is_err());
    }

    #[test]
    fn target_must_be_a_real_direct_child() {
        let xml = "<mxfile><!--<diagram/>--><diagram/></mxfile>";
        assert!(revision(xml.as_bytes(), 0, xml.find("<diagram").unwrap()).is_err());
        assert!(revision(xml.as_bytes(), 0, xml.rfind("<diagram").unwrap()).is_ok());
    }
}
