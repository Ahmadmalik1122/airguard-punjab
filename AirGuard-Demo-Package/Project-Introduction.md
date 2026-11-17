# Short Project Introduction

## 30-second version

AirGuard Punjab is a production-deployed air-quality intelligence platform for the ten administrative divisions of Punjab, Pakistan. It converts live CAMS atmospheric-model data from Open-Meteo into understandable US AQI categories, pollutant comparisons, 30-day model history, a 48-hour provider forecast, health guidance, secure email reports and alerts, and a Gemini-powered assistant grounded in the same live dataset. The system is built with React, TypeScript, Express, Turso, Brevo, and Vercel, and it clearly labels model estimates so they are never presented as ground-station measurements.

## 60–90 second university introduction

Punjab faces repeated smog episodes, but raw pollution data is difficult for ordinary users to interpret. Our project, **AirGuard Punjab**, addresses this problem by presenting current air quality, pollutant concentrations, trends, forecast information, and practical category-based precautions in one responsive web application.

The application covers Lahore, Rawalpindi, Gujrat, Gujranwala, Faisalabad, Sargodha, Multan, Sahiwal, Dera Ghazi Khan, and Bahawalpur. Each division uses the headquarters coordinate to request CAMS global atmospheric-composition model output through the Open-Meteo Air Quality API. The dashboard displays US AQI, European AQI where available, PM2.5, PM10, nitrogen dioxide, ozone, sulfur dioxide, and carbon monoxide.

AirGuard also includes a secure subscription system. Verified users can receive threshold alerts, recovery notices, and one daily report containing AQI, PM2.5, previous-day comparison, the day's forecast peak, and weather context. Brevo delivers the messages, Turso stores durable state, and authenticated webhooks distinguish provider acceptance from actual delivery.

The AirGuard AI assistant uses Gemini server-side. Before each answer, the backend builds a structured snapshot from the same live CAMS data used by the website. The model is instructed not to invent readings and to identify the source and timestamp. Importantly, this project does **not** claim physical sensor data or a custom trained forecasting model; those are future improvements.

## One-sentence problem statement

People need a trustworthy and understandable way to compare Punjab's air quality, plan around pollution peaks, and receive timely information without having to interpret raw atmospheric datasets.

## One-sentence solution statement

AirGuard Punjab turns live provider model data into a responsive decision-support dashboard, secure email automation, and a data-grounded conversational assistant.

## Core objective

Make air-quality information for Punjab easier to understand and act on while remaining technically honest about source, uncertainty, coverage, and system limitations.
