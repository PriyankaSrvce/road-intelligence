"""Team 11 Road Intelligence — Streamlit Dashboard (E5–E7 Skeleton).

Runs on dummy data in the shared Schema 1.0 contract (dashboard/dummy_data.py).
Keep local only; wire to FastAPI/PostGIS once teammates' endpoints exist.

Run from repo root:
    streamlit run dashboard/app.py
"""
import sys
from pathlib import Path

import pydeck as pdk
import streamlit as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dashboard.dummy_data import (  # noqa: E402
    MODEL_VERSION,
    generate_dummy_data,
    render_schema_preview,
)

st.set_page_config(page_title="Team 11 Road Intelligence", layout="wide")

df_seg, df_hist, det_records = generate_dummy_data(seed=42)

st.title("Bengaluru Road Condition Intelligence")
st.info(
    f"Demo mode (synthetic dummy data in Schema 1.0) | Active model: `{MODEL_VERSION}` | Local only",
    icon="ℹ️",
)

page = st.sidebar.radio(
    "Navigation",
    ["Map Overview", "Segment Inspector", "Temporal Trend", "Risk Ranking"],
)

band_filter = st.sidebar.multiselect(
    "Filter Score Bands",
    ["Good", "Fair", "Poor", "Very Poor"],
    default=["Good", "Fair", "Poor", "Very Poor"],
)
filtered_seg = df_seg[df_seg["score_band"].isin(band_filter)]

if page == "Map Overview":
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Total Segments", len(filtered_seg))
    c2.metric("Mean Condition Score", f"{filtered_seg['condition_score'].mean():.1f}" if len(filtered_seg) else "0.0")
    c3.metric("Poor / Very Poor", int(filtered_seg["score_band"].isin(["Poor", "Very Poor"]).sum()))
    c4.metric("Good", int((filtered_seg["score_band"] == "Good").sum()))

    st.subheader("Road Segments by Condition Score Band")
    st.caption("0-25 Good (Green) | 26-50 Fair (Yellow) | 51-75 Poor (Orange) | 76-100 Very Poor (Red)")

    layer = pdk.Layer(
        "ScatterplotLayer",
        data=filtered_seg,
        get_position="[longitude, latitude]",
        get_fill_color="color",
        get_radius=450,
        pickable=True,
    )
    view = pdk.ViewState(latitude=12.93, longitude=77.60, zoom=11)
    st.pydeck_chart(
        pdk.Deck(
            layers=[layer],
            initial_view_state=view,
            tooltip={"text": "{road_segment_id}: {road_name}\nScore: {condition_score} ({score_band})"},
        )
    )
    st.dataframe(
        filtered_seg[["road_segment_id", "road_name", "zone", "condition_score", "score_band", "predicted_30d_score"]],
        use_container_width=True,
        hide_index=True,
    )

elif page == "Segment Inspector":
    st.subheader("Segment Image Viewer (Schema 1.0 Detections)")
    sid = st.selectbox("Select Road Segment", df_seg["road_segment_id"].tolist())
    seg_info = df_seg[df_seg["road_segment_id"] == sid].iloc[0]
    rec = det_records[sid]

    col_img, col_meta = st.columns([1.1, 1])
    with col_img:
        st.image(render_schema_preview(rec), caption=f"{rec['image_id']} ({rec['num_detections']} detections)", use_container_width=True)
    with col_meta:
        st.markdown(f"**{seg_info['road_name']}** ({seg_info['zone']})")
        st.metric("Condition Score", f"{seg_info['condition_score']} ({seg_info['score_band']})")
        st.json(rec)

elif page == "Temporal Trend":
    st.subheader("Condition Score Trend & 14-Day Forecast")
    sid = st.selectbox("Select Segment", df_seg["road_segment_id"].tolist(), key="trend_sid")
    sub = df_hist[df_hist["road_segment_id"] == sid].set_index("date")
    st.line_chart(sub["condition_score"])
    st.dataframe(sub.reset_index(), use_container_width=True, hide_index=True)

elif page == "Risk Ranking":
    st.subheader("Maintenance Risk Ranking")
    cols = [
        "risk_rank", "road_segment_id", "road_name", "zone",
        "condition_score", "score_band", "deterioration_rate_per_week",
        "predicted_30d_score", "predicted_30d_band",
    ]
    st.dataframe(filtered_seg[cols], use_container_width=True, hide_index=True)
