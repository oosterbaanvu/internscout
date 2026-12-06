interface StudentExperience {
  status: "concept" | "gepubliceerd";
  publicationApproved: boolean;
  title: string;
  education: string;
  level: "hbo" | "wo";
  placeType: string;
  region: string;
  goal: string;
  contribution: string;
  result: string;
  studentName?: { value: string; permissionRecorded: boolean };
  companyName?: { value: string; permissionRecorded: boolean };
  quote?: { value: string; permissionRecorded: boolean };
  photo?: { src: string; alt: string; permissionRecorded: boolean };
}

// Neem hier alleen gegevens op die in het publieke verhaal mogen worden gebruikt.
const experiences: StudentExperience[] = [];

export const publishedExperiences = experiences.filter(
  (experience) => experience.status === "gepubliceerd" && experience.publicationApproved,
);

export function publicPhoto(experience: StudentExperience) {
  const photo = experience.photo;
  return photo?.permissionRecorded && /^\/ervaringen-media\/[a-z\d][a-z\d.-]*\.(webp|jpe?g|png)$/i.test(photo.src)
    ? photo
    : undefined;
}

export const publishedPhotoPaths = new Set(
  publishedExperiences.flatMap((experience) => {
    const photo = publicPhoto(experience);
    return photo ? [photo.src] : [];
  }),
);
