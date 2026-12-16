import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import * as React from "react";

interface PermitResumeLinkProps {
  ownerName?: string;
  businessName?: string;
  resumeUrl: string;
}

export const PermitResumeLink = ({
  ownerName = "there",
  businessName,
  resumeUrl,
}: PermitResumeLinkProps) => (
  <Html>
    <Head />
    <Preview>Your catering permit application is saved — pick up where you left off</Preview>
    <Body style={main}>
      <Container style={container}>
        <Heading style={h1}>Your permit application is saved</Heading>
        <Text style={text}>Hi {ownerName},</Text>
        <Text style={text}>
          Your progress on the Santa Clara County catering permit application
          {businessName ? ` for ${businessName}` : ""} has been saved, including
          your full conversation with the assistant. Use the button below to
          continue on any phone, tablet or computer.
        </Text>

        <Section style={buttonSection}>
          <Button href={resumeUrl} style={button}>
            Continue my application
          </Button>
        </Section>

        <Text style={small}>
          Or copy this link into your browser:
          <br />
          {resumeUrl}
        </Text>
        <Text style={small}>
          Keep this link private — anyone who has it can open your application.
        </Text>

        <Hr style={hr} />

        <Text style={footer}>
          Culinary Block
          <br />
          1901 Las Plumas Ave, San Jose, CA 95133
          <br />
          culinaryblockkitchen@gmail.com
        </Text>
      </Container>
    </Body>
  </Html>
);

export default PermitResumeLink;

const main = {
  backgroundColor: "#f9fafb",
  fontFamily: "HelveticaNeue,Helvetica,Arial,sans-serif",
  padding: "40px 0",
};

const container = {
  backgroundColor: "#ffffff",
  border: "1px solid #e5e7eb",
  borderRadius: "8px",
  margin: "0 auto",
  padding: "40px",
  maxWidth: "600px",
};

const h1 = {
  color: "#111827",
  fontSize: "24px",
  fontWeight: "700",
  margin: "0 0 20px",
};

const text = {
  color: "#4b5563",
  fontSize: "16px",
  lineHeight: "24px",
  margin: "0 0 16px",
};

const buttonSection = {
  margin: "28px 0",
};

const button = {
  backgroundColor: "#059669",
  borderRadius: "8px",
  color: "#ffffff",
  fontSize: "16px",
  fontWeight: "600",
  padding: "14px 24px",
  textDecoration: "none",
};

const small = {
  color: "#6b7280",
  fontSize: "13px",
  lineHeight: "20px",
  margin: "0 0 12px",
  wordBreak: "break-all" as const,
};

const hr = {
  borderColor: "#e5e7eb",
  margin: "24px 0",
};

const footer = {
  color: "#9ca3af",
  fontSize: "12px",
  lineHeight: "18px",
};
