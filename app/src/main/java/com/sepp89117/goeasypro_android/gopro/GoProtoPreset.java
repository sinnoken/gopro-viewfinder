package com.sepp89117.goeasypro_android.gopro;

import android.app.Application;
import android.content.Context;

import com.sepp89117.goeasypro_android.R;

import java.util.ArrayList;
import java.util.List;

import open_gopro.PresetStatus;

public class GoProtoPreset {
    private final Context _context;
    private final Application _application;

    private final int _id;
    private final PresetStatus.EnumPresetIcon _icon;
    private final PresetStatus.EnumPresetTitle _title_id;
    private final PresetStatus.EnumFlatMode _mode;
    private final boolean _user_defined;
    private final boolean _is_modified;
    private final ArrayList<GoSetting> _setting_array;
    private final boolean _isValid;

    private final String _preset_title;
    private final String _mode_title;

    public GoProtoPreset(Context context, PresetStatus.Preset preset, Application application) {
        this._context = context;
        this._application = application;

        this._id = preset.getId();
        this._mode = preset.getMode();
        this._title_id = preset.getTitleId();
        this._user_defined = preset.getUserDefined();
        this._icon = preset.getIcon();
        this._setting_array = new ArrayList<>();
        List<PresetStatus.PresetSetting> sList = preset.getSettingArrayList();
        for (PresetStatus.PresetSetting pSetting : sList) {
            _setting_array.add(new GoSetting(pSetting.getId(), pSetting.getValue(), _application));
        }
        this._is_modified = preset.getIsModified();

        int known = titleText(this._title_id);
        if (!preset.getCustomName().isEmpty()) this._preset_title = preset.getCustomName();
        else this._preset_title = known != 0 ? context.getString(known) : getReadableTitle(this._title_id.toString());
        this._mode_title = getReadableTitle(this._mode.toString());

        this._isValid = !this._mode_title.equals("Unknown");
    }

    /** The names that HERO9, 10 and 12 use for their own modes, in the same words as the web remote. 0: no translation. */
    private static int titleText(PresetStatus.EnumPresetTitle title) {
        switch (title) {
            case PRESET_TITLE_ACTIVITY: return R.string.str_Activity;
            case PRESET_TITLE_STANDARD: return R.string.str_Standard;
            case PRESET_TITLE_CINEMATIC: return R.string.str_Cinematic;
            case PRESET_TITLE_PHOTO: return R.string.str_Photo;
            case PRESET_TITLE_LIVE_BURST: return R.string.str_Live_Burst;
            case PRESET_TITLE_BURST: return R.string.str_Burst_Photo;
            case PRESET_TITLE_NIGHT: return R.string.str_Night_Photo;
            case PRESET_TITLE_TIME_WARP: return R.string.str_Time_Warp;
            case PRESET_TITLE_TIME_LAPSE: return R.string.str_Time_Lapse;
            case PRESET_TITLE_NIGHT_LAPSE: return R.string.str_Night_Lapse;
            case PRESET_TITLE_VIDEO: return R.string.str_Video;
            case PRESET_TITLE_SLOMO: return R.string.str_Slo_Mo;
            case PRESET_TITLE_BASIC: return R.string.str_Basic;
            case PRESET_TITLE_ULTRA_SLO_MO: return R.string.str_Ultra_Slo_Mo;
            case PRESET_TITLE_STAR_TRAIL: return R.string.str_Star_Trail;
            case PRESET_TITLE_LIGHT_PAINTING: return R.string.str_Light_Painting;
            case PRESET_TITLE_LIGHT_TRAIL: return R.string.str_Light_Trail;
            default: return 0;
        }
    }

    private String getReadableTitle(String enumTitle) {
        StringBuilder title = new StringBuilder(enumTitle.replaceAll("FLAT_MODE_|PRESET_GROUP_ID_|PRESET_ICON_|PRESET_TITLE_", "").toLowerCase().replaceAll("_", " "));
        String[] titleSplit = title.toString().split(" ");
        title = new StringBuilder();

        for (int i = 0; i < titleSplit.length; i++) {
            String split = titleSplit[i];
            title.append(split.substring(0, 1).toUpperCase()).append(split.substring(1));
            if (i < titleSplit.length - 1) title.append(" ");
        }

        return title.toString();
    }

    public boolean isValid() {
        return _isValid;
    }

    public int getId() {
        return _id;
    }

    int getMode() {
        return _mode.getNumber();
    }

    public String getPresetTitle() {
        return _preset_title;
    }

    public String getModeTitle() {
        return _mode_title;
    }

    public ArrayList<GoSetting> getSettingArray() {
        return _setting_array;
    }

    public String getSettingsString() {
        StringBuilder settingsStr = new StringBuilder();
        for (int i = 0; i < _setting_array.size(); i++) {
            GoSetting goSetting = _setting_array.get(i);
            settingsStr.append(goSetting.getCurrentOptionName());
            if (i < _setting_array.size() - 1) settingsStr.append(" | ");
        }

        return settingsStr.toString();
    }
}
