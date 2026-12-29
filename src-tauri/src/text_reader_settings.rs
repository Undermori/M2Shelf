use crate::db::{AppResult, Database};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TextReaderSettings {
    pub mode: String,
    pub theme: String,
    pub writing_mode: String,
    pub font_family: String,
    pub custom_font_family: String,
    pub font_size: f64,
    pub font_weight: f64,
    pub italic: bool,
    pub alignment: String,
    pub line_height: f64,
    pub paragraph_spacing: f64,
    pub letter_spacing: f64,
    pub word_spacing: f64,
    pub max_width: f64,
    pub horizontal_margin: f64,
    pub vertical_margin: f64,
    pub background_color: String,
    pub text_color: String,
    pub brightness: f64,
    pub contrast: f64,
    pub saturation: f64,
    pub sepia: f64,
    pub hue: f64,
    pub negative: bool,
}
impl Default for TextReaderSettings {
    fn default() -> Self {
        Self {
            mode: "PAGED".into(),
            theme: "APP".into(),
            writing_mode: "HORIZONTAL".into(),
            font_family: "SYSTEM".into(),
            custom_font_family: String::new(),
            font_size: 22.0,
            font_weight: 400.0,
            italic: false,
            alignment: "left".into(),
            line_height: 1.8,
            paragraph_spacing: 0.7,
            letter_spacing: 0.0,
            word_spacing: 0.0,
            max_width: 800.0,
            horizontal_margin: 32.0,
            vertical_margin: 24.0,
            background_color: "#f5eedf".into(),
            text_color: "#302b25".into(),
            brightness: 100.0,
            contrast: 100.0,
            saturation: 100.0,
            sepia: 0.0,
            hue: 0.0,
            negative: false,
        }
    }
}
fn is_safe_custom_font_name(value: &str) -> bool {
    value.chars().count() <= 120
        && !value
            .chars()
            .any(|c| c.is_control() || matches!(c, ';' | '{' | '}' | '"' | '\'' | '\\' | '<' | '>'))
        && !value.to_ascii_lowercase().contains("url(")
}

impl TextReaderSettings {
    pub fn validate(&self) -> AppResult<()> {
        let color = |value: &str| {
            value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
        };
        let numeric = [
            (self.font_size, 12.0, 40.0),
            (self.font_weight, 300.0, 800.0),
            (self.line_height, 1.2, 2.6),
            (self.paragraph_spacing, 0.0, 2.0),
            (self.letter_spacing, 0.0, 0.2),
            (self.word_spacing, 0.0, 0.5),
            (self.max_width, 400.0, 1200.0),
            (self.horizontal_margin, 12.0, 80.0),
            (self.vertical_margin, 12.0, 80.0),
            (self.brightness, 50.0, 150.0),
            (self.contrast, 50.0, 150.0),
            (self.saturation, 0.0, 150.0),
            (self.sepia, 0.0, 100.0),
            (self.hue, 0.0, 360.0),
        ];
        if !matches!(self.mode.as_str(), "PAGED" | "SCROLL")
            || !matches!(self.writing_mode.as_str(), "HORIZONTAL" | "VERTICAL_RL")
            || !matches!(
                self.theme.as_str(),
                "APP"
                    | "PAPER"
                    | "SEPIA"
                    | "SOLARIZED"
                    | "GREEN"
                    | "DUSK"
                    | "NORD"
                    | "NIGHT"
                    | "CUSTOM"
            )
            || !matches!(self.font_family.as_str(), "SYSTEM" | "SERIF" | "MONO")
            || !is_safe_custom_font_name(&self.custom_font_family)
            || !matches!(
                self.alignment.as_str(),
                "left" | "center" | "right" | "justify"
            )
            || !color(&self.background_color)
            || !color(&self.text_color)
            || numeric
                .into_iter()
                .any(|(v, min, max)| !v.is_finite() || v < min || v > max)
        {
            return Err("COMIC_INVALID_SETTINGS".into());
        }
        Ok(())
    }
}
pub fn get(database: &Database) -> AppResult<TextReaderSettings> {
    database.read_snapshot(|c| {
        let value: Option<String> = c
            .query_row(
                "SELECT value FROM settings WHERE key='text_reader'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let settings: TextReaderSettings = value
            .as_deref()
            .and_then(|v| serde_json::from_str(v).ok())
            .unwrap_or_default();
        Ok(if settings.validate().is_ok() {
            settings
        } else {
            TextReaderSettings::default()
        })
    })
}
pub fn save(database: &Database, settings: TextReaderSettings) -> AppResult<TextReaderSettings> {
    settings.validate()?;
    database.connect()?.execute("INSERT INTO settings(key,value) VALUES('text_reader',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [serde_json::to_string(&settings).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
    Ok(settings)
}

/// Enumerate locally installed OS font family names without bundling any font files.
pub fn list_system_fonts() -> Vec<String> {
    #[cfg(windows)]
    {
        use std::collections::BTreeSet;
        use windows_sys::Win32::Graphics::Gdi::{
            EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW,
        };

        unsafe extern "system" fn callback(
            lpelfe: *const LOGFONTW,
            _lpntme: *const TEXTMETRICW,
            _font_type: u32,
            lparam: isize,
        ) -> i32 {
            if lpelfe.is_null() || lparam == 0 {
                return 1;
            }
            let set = &mut *(lparam as *mut BTreeSet<String>);
            if set.len() >= 600 {
                return 0;
            }
            let face = &(*lpelfe).lfFaceName;
            let len = face.iter().position(|&c| c == 0).unwrap_or(face.len());
            let name = String::from_utf16_lossy(&face[..len]);
            let trimmed = name.trim();
            if !trimmed.is_empty() && !trimmed.starts_with('@') && is_safe_custom_font_name(trimmed)
            {
                set.insert(trimmed.to_owned());
            }
            1
        }

        let mut families = BTreeSet::<String>::new();
        unsafe {
            let hdc = GetDC(std::ptr::null_mut());
            if !hdc.is_null() {
                let mut lf: LOGFONTW = std::mem::zeroed();
                lf.lfCharSet = DEFAULT_CHARSET;
                EnumFontFamiliesExW(
                    hdc,
                    &lf,
                    Some(callback),
                    (&mut families as *mut BTreeSet<String>) as isize,
                    0,
                );
                ReleaseDC(std::ptr::null_mut(), hdc);
            }
        }
        families.into_iter().collect()
    }
    #[cfg(not(windows))]
    {
        vec![
            "Noto Serif CJK SC".into(),
            "Noto Sans CJK SC".into(),
            "Georgia".into(),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_preferences_persist_independently_and_invalid_saves_preserve_previous_values() {
        let temp = tempfile::tempdir().unwrap();
        let database = Database::new(temp.path().join("preferences.sqlite"));
        database.migrate().unwrap();
        database
            .connect()
            .unwrap()
            .execute(
                "INSERT INTO settings(key,value) VALUES('theme','light')",
                [],
            )
            .unwrap();
        let preferences = TextReaderSettings {
            mode: "SCROLL".into(),
            theme: "SEPIA".into(),
            font_size: 30.0,
            ..Default::default()
        };
        save(&database, preferences.clone()).unwrap();
        assert_eq!(get(&database).unwrap().font_size, 30.0);
        let invalid = TextReaderSettings {
            background_color: "url(https://example.invalid)".into(),
            ..preferences
        };
        assert!(save(&database, invalid).is_err());
        assert_eq!(get(&database).unwrap().theme, "SEPIA");
        assert_eq!(
            database
                .connect()
                .unwrap()
                .query_row("SELECT value FROM settings WHERE key='theme'", [], |row| {
                    row.get::<_, String>(0)
                })
                .unwrap(),
            "light"
        );
        for skin in [
            "PAPER",
            "SEPIA",
            "SOLARIZED",
            "GREEN",
            "DUSK",
            "NORD",
            "NIGHT",
        ] {
            let saved = save(
                &database,
                TextReaderSettings {
                    theme: skin.into(),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(saved.theme, skin);
            assert_eq!(get(&database).unwrap().theme, skin);
        }
        database
            .connect()
            .unwrap()
            .execute(
                "UPDATE settings SET value='invalid' WHERE key='text_reader'",
                [],
            )
            .unwrap();
        assert_eq!(get(&database).unwrap().font_size, 22.0);
    }

    #[test]
    fn upgrades_legacy_json_validates_writing_mode_and_custom_font_safety() {
        let temp = tempfile::tempdir().unwrap();
        let database = Database::new(temp.path().join("legacy.sqlite"));
        database.migrate().unwrap();

        // 0.5.21 旧版配置缺少 writingMode 与 customFontFamily，反序列化必须保留原有设置
        database
            .connect()
            .unwrap()
            .execute(
                "INSERT INTO settings(key,value) VALUES('text_reader', ?1)",
                [r#"{"mode":"SCROLL","theme":"PAPER","fontFamily":"SERIF","fontSize":28}"#],
            )
            .unwrap();
        let upgraded = get(&database).unwrap();
        assert_eq!(upgraded.mode, "SCROLL");
        assert_eq!(upgraded.theme, "PAPER");
        assert_eq!(upgraded.font_family, "SERIF");
        assert_eq!(upgraded.font_size, 28.0);
        assert_eq!(upgraded.writing_mode, "HORIZONTAL");
        assert_eq!(upgraded.custom_font_family, "");

        // 合法竖排与本机字体保存
        let vertical = save(
            &database,
            TextReaderSettings {
                writing_mode: "VERTICAL_RL".into(),
                custom_font_family: "LXGW WenKai".into(),
                ..upgraded
            },
        )
        .unwrap();
        assert_eq!(vertical.writing_mode, "VERTICAL_RL");
        assert_eq!(get(&database).unwrap().custom_font_family, "LXGW WenKai");

        // 非法排版方向与 CSS/HTML 注入字体名必须被拒绝
        for bad_font in [
            "Bad;color:red",
            "Bad{x}",
            "Bad<script>",
            "url(http://evil)",
            "A".repeat(121).as_str(),
        ] {
            let attempt = TextReaderSettings {
                custom_font_family: bad_font.into(),
                ..Default::default()
            };
            assert!(
                save(&database, attempt).is_err(),
                "expected {bad_font} to fail"
            );
        }
        assert!(save(
            &database,
            TextReaderSettings {
                writing_mode: "SIDEWAYS".into(),
                ..Default::default()
            }
        )
        .is_err());

        // 枚举出来的系统字体均须满足同一安全规则且不含 @ 竖排别名
        for font in list_system_fonts() {
            assert!(!font.starts_with('@'));
            assert!(is_safe_custom_font_name(&font));
        }
    }
}
